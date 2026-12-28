// Moves an expiry date forward from what the emails prove, so nobody has to
// open the programme's app to check. Two kinds of proof: an email that names
// the day of a stay, and a balance that changed between two emails, where the
// programme's rule says such a change always counts (member-rules.ts).
//
// The change happened some time after the earlier email, so the date is worked
// out from that earlier day. It can be a little early, never too late.

import { lastsUntil, MEMBER_RULES } from "../transfer-partners/member-rules";
import { PROGRAMS, type ProgramKey } from "../transfer-partners/programs";
import { validDay } from "./dates";
import type { RewardReading } from "./types";

/** `on`: points last until at least this day. `seen`: the day of the email that proved it. */
export type WorkedOut = { on: string; seen: string };

export function workedOutExpiry(program: string, readings: RewardReading[]): WorkedOut | null {
  if (!Object.hasOwn(PROGRAMS, program)) return null;
  const { clock, proof } = MEMBER_RULES[program as ProgramKey].expiry;
  if (!clock) return null;
  const mine = readings.filter((r) => r.program === program && validDay(r.as_of));
  // Two accounts in one mailbox would make every other email look like a change.
  if (new Set(mine.map((r) => r.account_tail ?? "")).size > 1) return null;

  const from: { day: string; seen: string }[] = mine
    .filter((r) => r.activity_on && validDay(r.activity_on) && r.activity_on <= r.as_of)
    .map((r) => ({ day: r.activity_on!, seen: r.as_of }));

  if (proof) {
    const history = mine.filter((r) => r.balance != null)
      .sort((a, b) => a.as_of.localeCompare(b.as_of) || a.source.at.localeCompare(b.source.at));
    const spent = new Set<number>();
    history.forEach((now, i) => {
      const before = history[i - 1];
      if (!before) return;
      const by = now.balance! - before.balance!;
      if (by < 0) spent.add(-by);
      // Exactly what was spent coming back is a cancelled booking, not new points.
      const changed = proof === "rise" ? by > 0 && !spent.has(by) : by !== 0;
      // A balance that drops to nothing may be the points expiring, not being spent.
      if (changed && now.balance! > 0) from.push({ day: before.as_of, seen: now.as_of });
    });
  }

  const last = from.sort((a, b) => b.day.localeCompare(a.day) || b.seen.localeCompare(a.seen))[0];
  const on = last && lastsUntil(clock, last.day);
  return on ? { on, seen: last.seen } : null;
}
