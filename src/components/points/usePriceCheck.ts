"use client";

// "Check prices again": starts a look-up for one route or city and follows it.
// It lives above the tabs, so moving to another tab doesn't lose the result,
// and it picks a running check back up after a reload.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isRunning, type PriceRun } from "@/lib/award-prices/saved";
import { tripPlace, type Trip } from "@/lib/points/trip";

export type CheckState = { status: "idle" } | { status: "checking" } | { status: "done" | "failed"; text: string };
export type PriceCheck = { stateOf: (trip: Trip) => CheckState; start: (trip: Trip) => void };

const POLL_MS = 5000;
const idOf = (t: Trip) => `${t.kind}|${tripPlace(t)}`;
const bodyOf = (t: Trip) => (t.kind === "flight" ? { kind: "flight", from: t.from, to: t.to } : { kind: "hotel", place: t.place });

export function usePriceCheck(runs: PriceRun[], reload: () => Promise<void>): PriceCheck {
  const [states, setStates] = useState<Record<string, CheckState>>({});
  const set = useCallback((id: string, state: CheckState) => setStates((old) => ({ ...old, [id]: state })), []);
  const latest = useRef(reload);
  useEffect(() => { latest.current = reload; }, [reload]);

  // Checks this page didn't start itself (before a reload, or on the mini).
  const [clock, setClock] = useState(() => Date.now());
  const running = useMemo(() => new Set(runs.filter((r) => isRunning(r, clock)).map((r) => `${r.kind}|${r.place}`)), [runs, clock]);
  const watching = running.size > 0;
  useEffect(() => {
    if (!watching) return;
    const t = window.setInterval(() => { setClock(Date.now()); void latest.current(); }, POLL_MS);
    return () => window.clearInterval(t);
  }, [watching]);

  const start = useCallback(async (trip: Trip) => {
    const id = idOf(trip);
    set(id, { status: "checking" });
    try {
      const res = await fetch("/api/rewards/prices", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(bodyOf(trip)) });
      const body = await res.json().catch(() => null) as { ok?: boolean; summary?: string; error?: string } | null;
      if (res.ok && body?.ok) await latest.current();
      set(id, res.ok && body?.ok ? { status: "done", text: body.summary ?? "Prices are up to date." }
        : { status: "failed", text: body?.error ?? body?.summary ?? "The check took too long. Please try again." });
    } catch {
      set(id, { status: "failed", text: "Couldn’t reach cardIQ. Check your connection and try again." });
    }
  }, [set]);

  const stateOf = useCallback((trip: Trip): CheckState => {
    const id = idOf(trip);
    const own = states[id];
    if (own?.status === "checking" || running.has(id)) return { status: "checking" };
    return own ?? { status: "idle" };
  }, [states, running]);

  return useMemo(() => ({ stateOf, start: (trip) => { void start(trip); } }), [stateOf, start]);
}
