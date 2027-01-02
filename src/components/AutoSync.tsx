"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  decideAutoSync, mayAttemptAfterFailure, isReauthRequired,
  gmailRefreshRequested, STALE_AFTER_MINUTES, type SyncStatusResponse,
} from "@/lib/gmail/auto-sync";
import { queueBrowserRefresh } from "@/lib/gmail/refresh-client";
import { runFullSync } from "@/lib/gmail/stream-sync";
import { useHiddenAlerts } from "@/lib/hidden-alerts";
import { HideButton } from "./HideAlert";

/**
 * Keeps cardIQ current without the user ever pressing Sync.
 *
 * Fires on three triggers, all funnelled through the same decision rules:
 *   1. after the first screen has settled
 *   2. window refocus — the tab is often left open for days
 *   3. a periodic re-check, so a permanently-open tab keeps ingesting
 *
 * Two things it deliberately does NOT do:
 *   • never starts the 8-year FIRST sync automatically (20–30 min) — that
 *     gets a one-click prompt instead
 *   • never fails silently — a dead Google grant becomes a persistent banner,
 *     because the failure mode of quiet auto-sync is a user who thinks their
 *     data is current when it stopped updating weeks ago (EDGE-03)
 */

/** Re-check cadence for a tab that stays open. */
const RECHECK_MS = STALE_AFTER_MINUTES * 60_000;
const POLL_ACTIVE_MS = 5_000;
const POLL_IDLE_MS = 60_000;

/** localStorage key: epoch ms of the last FAILED attempt (drives backoff). */
const FAIL_KEY = "cardiq:autosync:lastFailedAt";

/**
 * Page / React-StrictMode concurrency guard. Module scope, not state:
 * two mounts of this component in the same page must not both start a sync.
 * Lifetime: the page session — reset on reload, which is correct, since an
 * interrupted sync leaves the cursor unadvanced and is safe to re-run.
 */
let syncInFlight = false;

type Phase =
  | { kind: "idle" }
  | { kind: "syncing"; text: string }
  | { kind: "done"; text: string }
  | { kind: "needs_first_sync" }
  | { kind: "error"; text: string; reauth: boolean };

function readFailedAt(): number | null {
  try {
    const raw = localStorage.getItem(FAIL_KEY);
    return raw === null ? null : Number(raw);
  } catch {
    return null; // storage blocked (private mode) — never let this stop a sync
  }
}
function writeFailedAt(v: number | null) {
  try {
    if (v === null) localStorage.removeItem(FAIL_KEY);
    else localStorage.setItem(FAIL_KEY, String(v));
  } catch { /* storage blocked — backoff degrades to per-session only */ }
}

export default function AutoSync({ enabled, onSynced, onStatus }: {
  enabled: boolean;
  onSynced?: () => void;
  onStatus: (value: SyncStatusResponse) => void;
}) {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const hidden = useHiddenAlerts();
  const abortRef = useRef<AbortController | null>(null);
  const checking = useRef(false);
  const lastCompletedAt = useRef<number | null>(null);
  const nextProbeAt = useRef(0);
  const usesWorker = useRef(false);
  const lastObservedChange = useRef(0);

  /** Runs the real sync. `force` skips the failure backoff (user clicked). */
  const doSync = useCallback(async (lookbackDays: number | undefined, force: boolean) => {
    if (syncInFlight) return;
    if (!force && !mayAttemptAfterFailure(readFailedAt())) return;

    syncInFlight = true;
    abortRef.current = new AbortController();
    setPhase({ kind: "syncing", text: "Checking Gmail…" });

    try {
      const r = await runFullSync(
        lookbackDays,
        (text) => setPhase({ kind: "syncing", text }),
        abortRef.current.signal
      );
      const bits: string[] = [];
      if (r.newTxns) bits.push(`${r.newTxns} new transaction${r.newTxns > 1 ? "s" : ""}`);
      if (r.newOrders) bits.push(`${r.newOrders} order${r.newOrders > 1 ? "s" : ""}`);
      if (r.matched) bits.push(`${r.matched} linked`);
      if (r.newVouchers) bits.push(`${r.newVouchers} voucher${r.newVouchers > 1 ? "s" : ""}`);
      if (bits.length) onSynced?.();
      const syncError = r.bankError ?? r.ordersError;
      if (syncError) throw new Error(syncError);
      lastCompletedAt.current = Date.now();
      writeFailedAt(null);

      // Only announce when something actually arrived. A pill that says
      // "up to date" after every navigation is noise, not information.
      if (bits.length) {
        setPhase({ kind: "done", text: bits.join(" · ") });
        setTimeout(() => setPhase({ kind: "idle" }), 8000);
      } else {
        setPhase({ kind: "idle" });
      }
    } catch (e) {
      const msg = (e as Error).message || "Sync failed";
      if ((e as Error).name === "AbortError") {
        setPhase({ kind: "idle" });
      } else {
        writeFailedAt(Date.now());
        setPhase({ kind: "error", text: msg, reauth: isReauthRequired(msg) });
      }
    } finally {
      syncInFlight = false;
      abortRef.current = null;
    }
  }, [onSynced]);

  /** Asks the server what state we're in, then acts on the shared rules. */
  const check = useCallback(async (force = false) => {
    if (syncInFlight || checking.current) return;
    const now = Date.now();
    if (!force && now < nextProbeAt.current) return;
    if (!usesWorker.current && !force) {
      if (!mayAttemptAfterFailure(readFailedAt())) return;
      const sinceCompletion = lastCompletedAt.current === null ? Infinity : now - lastCompletedAt.current;
      if (sinceCompletion >= 0 && sinceCompletion < RECHECK_MS) return;
    }
    checking.current = true;
    nextProbeAt.current = now + POLL_IDLE_MS;
    try {
      const res = await fetch("/api/gmail/sync-status");
      if (!res.ok) return; // not signed in / transient — stay quiet, retry next trigger
      const json = (await res.json()) as SyncStatusResponse;
      onStatus(json);
      usesWorker.current = !!json.background;

      // Re-derive locally rather than trusting the server's copy blindly —
      // same function, so they agree, and the client stays correct if the
      // response shape ever lags behind.
      const decision = decideAutoSync({
        hasRefreshToken: json.hasRefreshToken,
        hasCursor: json.hasCursor,
        lastSyncedAt: json.lastSyncedAt,
      });

      if (decision.action === "prompt") {
        setPhase({ kind: "needs_first_sync" });
      } else if (json.background) {
        const updateTime = Date.parse(json.background.lastChangeAt ?? "");
        if (updateTime > lastObservedChange.current) {
          lastObservedChange.current = updateTime;
          onSynced?.();
        }
        if (json.background.phase === "queued" || json.background.phase === "running") {
          nextProbeAt.current = Date.now() + POLL_ACTIVE_MS;
          setPhase({ kind: "syncing", text: json.background.phase === "queued" ? "Gmail refresh queued on the Mini…" : "The Mini is refreshing Gmail…" });
        } else if (json.background.error) {
          setPhase({ kind: "error", text: json.background.error, reauth: isReauthRequired(json.background.error) });
        } else {
          setPhase({ kind: "idle" });
        }
      } else if (decision.action === "sync") {
        await doSync(undefined, false); // rollout fallback, always incremental
      } else if (decision.action === "skip" && json.lastSyncedAt) {
        lastCompletedAt.current = Math.min(Date.parse(json.lastSyncedAt), Date.now());
      }
      // "skip" / "blocked" → show nothing. Blocked is surfaced by Cards →
      // Gmail connection, which already explains how to reconnect.
    } catch {
      // Network blip on a background probe is not worth alarming about; the
      // next focus/interval trigger retries.
    } finally {
      checking.current = false;
    }
  }, [doSync, onStatus, onSynced]);

  useEffect(() => {
    if (!enabled) return;
    const frame = requestAnimationFrame(() => void check());
    const onFocus = () => { if (document.visibilityState === "visible") void check(); };
    const onRequest = () => { void check(true); };
    window.addEventListener("focus", onFocus);
    window.addEventListener(gmailRefreshRequested, onRequest);
    document.addEventListener("visibilitychange", onFocus);
    const id = setInterval(() => void check(), POLL_ACTIVE_MS);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener(gmailRefreshRequested, onRequest);
      document.removeEventListener("visibilitychange", onFocus);
      clearInterval(id);
    };
  }, [check, enabled]);
  useEffect(() => {
    lastObservedChange.current = Date.now();
    return () => abortRef.current?.abort();
  }, []);

  async function retry() {
    try {
      if (usesWorker.current && await queueBrowserRefresh()) return;
      await doSync(undefined, true);
    } catch (error) {
      setPhase({ kind: "error", text: (error as Error).message, reauth: false });
    }
  }

  if (phase.kind === "idle") return null;

  const base =
    "sync-notice fixed z-50 bottom-4 right-4 max-w-sm rounded-xl border px-4 py-2.5 text-sm shadow-card backdrop-blur-md";

  if (phase.kind === "syncing") {
    return (
      <div className={`${base} border-rim bg-surface/95 text-mist/75`} role="status" aria-live="polite">
        <span className="inline-block w-2 h-2 rounded-full bg-gold animate-pulse mr-2 align-middle" />
        {phase.text}
      </div>
    );
  }

  if (phase.kind === "done") {
    return (
      <div className={`${base} border-emerald/40 bg-emerald/10 text-emerald`} role="status" aria-live="polite">
        ✓ Synced — {phase.text}
      </div>
    );
  }

  if (phase.kind === "needs_first_sync") {
    if (hidden.has("autosync:first")) return null;
    return (
      <div className={`${base} border-gold/40 bg-surface/95 text-mist/85`}>
        <div className="font-medium text-gold mb-1">One-time setup: import your history</div>
        <p className="text-xs text-mist/65 mb-2.5">
          cardIQ needs to finish importing your email history. The first import can take
          20–30 minutes. After that, cardIQ keeps itself up to date automatically.
        </p>
        <div className="flex gap-2">
          <button onClick={() => doSync(undefined, true)}
            className="bg-gold-shimmer text-ink px-3 py-1.5 rounded-lg text-xs font-semibold hover:opacity-90 transition-all">
            Import now
          </button>
          <HideButton ids={["autosync:first"]} what="importing your history" />
        </div>
      </div>
    );
  }

  // error — persistent (no auto-dismiss) when the grant is dead, because that
  // state never fixes itself. A hidden one is back at the next sign-in, and the
  // daily check on the mini reports missing charges whatever is hidden here.
  if (hidden.has(phase.reauth ? "autosync:reauth" : "autosync:failed")) return null;
  return (
    <div className={`${base} border-ruby/40 bg-ruby/10 text-ruby`} role="alert">
      <div className="font-medium mb-0.5">
        {phase.reauth ? "Gmail needs reconnecting" : "Auto-sync failed"}
      </div>
      <p className="text-xs opacity-90">{phase.text}</p>
      <div className="flex gap-2 mt-2">
        {phase.reauth ? <a href="/auth/start"
          className="inline-flex items-center px-3 py-1.5 rounded-lg border border-ruby/40 text-xs hover:bg-ruby/15 transition-all">
          Reconnect Gmail
        </a> : <button onClick={() => void retry()}
          className="px-3 py-1.5 rounded-lg border border-ruby/40 text-xs hover:bg-ruby/15 transition-all">
          Retry
        </button>}
        <HideButton ids={[phase.reauth ? "autosync:reauth" : "autosync:failed"]} what="Gmail sync" />
      </div>
    </div>
  );
}
