// The daily price job's status report, in the shape AI HQ's `needs-yes` list
// collects from ~/.check-reports (same as the missing-charge watch), so a job
// that fails or goes quiet shows red instead of leaving old prices looking new.

import type { CheckReport } from "@/lib/gmail/charge-watch";

export type Checked = { name: string; ok: boolean; summary: string };

export function pricesReport(checked: Checked[], left: number, lastGood: string | null, now: Date): CheckReport {
  const failed = checked.filter((c) => !c.ok);
  // One page that can't be read is retried by itself. All of them failing is a
  // broken job: no credit, a refused key, or the web tools switched off.
  const ok = checked.length === 0 || failed.length < checked.length;
  const ran_at = now.toISOString();
  const done = checked.length - failed.length;
  const summary = checked.length === 0
    ? "Every points price is less than a month old."
    : [
      `Checked points prices for ${done} of ${checked.length} place${checked.length === 1 ? "" : "s"}`,
      left ? `${left} more wait for the next run` : "",
      ...failed.map((f) => `${f.name}: ${f.summary}`),
    ].filter(Boolean).join(". ");
  return { check: "cardiq-prices", ran_at, ok, summary, items: [], last_good: ok ? ran_at : lastGood };
}

export const pricesDidNotRun = (message: string, lastGood: string | null, now: Date): CheckReport =>
  ({ check: "cardiq-prices", ran_at: now.toISOString(), ok: false, summary: `Did not run: ${message}`, items: [], last_good: lastGood });
