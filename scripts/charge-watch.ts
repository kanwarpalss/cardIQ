/**
 * charge-watch.ts — the missing-charge watch. Read-only on the bank side; the
 * only thing it stores is the body of any newly downloaded email, in the same
 * archive the sync uses. See src/lib/gmail/charge-watch.ts for what it checks.
 *
 * Runs daily under PM2 on the Mac mini (`cardiq-watch`). Writes one report to
 * ~/.check-reports/cardiq-charge-watch.json, which AI HQ's `needs-yes` list
 * collects. A run that fails still writes a report saying so: a check that
 * goes quiet is how this one stayed broken for eight weeks.
 *
 *   npx tsx scripts/charge-watch.ts            # print only
 *   npx tsx scripts/charge-watch.ts --write    # print and save the report
 *   npx tsx scripts/charge-watch.ts --days 62  # look further back
 */
import { buildReport, runChargeWatch, windowFor } from "../src/lib/gmail/charge-watch";
import { runCheck } from "./check-job";

const at = process.argv.indexOf("--days"), asked = at < 0 ? NaN : Number(process.argv[at + 1]);
void runCheck("cardiq-charge-watch", async (sb, lastGood) => {
  const days = Number.isInteger(asked) && asked > 0 ? asked : windowFor(lastGood, Date.now());
  return buildReport(await runChargeWatch(sb, days), lastGood, new Date());
});
