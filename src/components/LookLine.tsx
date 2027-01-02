"use client";

import { useEffect, useState } from "react";
import { hideAlerts, useHiddenAlerts } from "@/lib/hidden-alerts";
import { plural } from "@/lib/points/labels";
import type { CheckedStatement, LookItem } from "@/lib/statements/desk";

export type Desk = { look: LookItem[]; ran_at: string | null; ran_ok: boolean; to_check: number | null; checked: CheckedStatement[] };

/** Asks the Statements desk, turning any failure into one plain sentence. */
export async function askDesk<T>(part = "", init?: RequestInit): Promise<T> {
  let res: Response;
  try { res = await fetch(`/api/statements${part}`, { cache: "no-store", ...init }); } catch { throw new Error("Couldn’t reach cardIQ. Check your connection."); }
  // A lapsed sign-in is sent to the login page rather than refused.
  if (res.redirected || res.status === 401) throw new Error("You’ve been signed out. Reload the page to sign in.");
  const body = await res.json().catch(() => null) as (T & { error?: string }) | null;
  if (!res.ok || !body) throw new Error(body?.error ?? "That took too long. It’s safe to try again.");
  return body;
}

// Hiding Home's line only quiets Home: it shows one thing and counts the rest, so the
// rest must still be there, unhidden, when he opens Statements.
const onHome = (key: string) => `home:${key}`;
const WAITING = onHome("statements-waiting");

/** Home's one line: the most urgent thing on the cards, how much else there is, and the way in. */
export function LookLineView({ desk, hidden, onOpen }: { desk: Pick<Desk, "look" | "to_check">; hidden: ReadonlySet<string>; onOpen: () => void }) {
  const items = desk.look.filter((l) => l.rank < 3 && !hidden.has(l.key) && !hidden.has(onHome(l.key)));
  const waiting = hidden.has(WAITING) ? 0 : desk.to_check ?? 0;
  if (!items.length && !waiting) return null;
  const toCheck = waiting ? `${plural(waiting, "statement")} to check` : "";
  const rest = [items.length > 1 ? `${items.length - 1} more` : "", toCheck].filter(Boolean).join(" and ");
  return <section aria-label="Worth a look" className="look-line">
    <p>{items.length ? <><strong>Worth a look</strong> {items[0].text}</> : <strong>{toCheck}</strong>}</p>
    <div>
      <button type="button" className="look-line-open" onClick={onOpen}>{items.length && rest ? rest : "Open Statements"}<span aria-hidden="true">{"\u00a0→"}</span></button>
      <button type="button" className="hide-alert" title="Hidden on Home until you next sign in" aria-label="Hide: worth a look"
        onClick={() => hideAlerts(...items.map((l) => onHome(l.key)), WAITING)}>Hide</button>
    </div>
  </section>;
}

export default function LookLine({ onOpen }: { onOpen: () => void }) {
  const [desk, setDesk] = useState<Desk | null>(null);
  const hidden = useHiddenAlerts();
  // Home only ever adds a line; the Statements screen is where a failure to load is shown.
  useEffect(() => { askDesk<Desk>().then(setDesk, (e: Error) => console.warn("[worth a look]", e.message)); }, []);
  return desk && <LookLineView desk={desk} hidden={hidden} onOpen={onOpen} />;
}
