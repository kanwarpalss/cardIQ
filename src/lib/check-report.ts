// The report every daily check leaves in ~/.check-reports, which AI HQ's "needs your yes"
// list collects. A check that fails still leaves one, so silence never looks like all clear.

export type CheckReport = {
  check: string;
  ran_at: string;
  ok: boolean;
  summary: string;
  items: { key: string; text: string }[];
  /** Newest run where every part worked; carried forward through failures. */
  last_good: string | null;
};

/** One run's report. `failed` names the parts that couldn't look: any at all and the run isn't ok. */
export function checkReport(check: string, failed: string[], summary: string, items: CheckReport["items"], lastGood: string | null, now: Date): CheckReport {
  const ok = failed.length === 0, ran_at = now.toISOString();
  return { check, ran_at, ok, summary: ok ? summary : `Only partly ran. ${failed.join("; ")}`, items, last_good: ok ? ran_at : lastGood };
}

export const didNotRun = (check: string, message: string, lastGood: string | null, now: Date): CheckReport =>
  ({ check, ran_at: now.toISOString(), ok: false, summary: `Did not run: ${message}`, items: [], last_good: lastGood });
