/**
 * controls-check.ts — the daily money controls: bills, refunds, double charges,
 * test charges, points and statement surprises. See src/lib/controls/ for the rules.
 * Changes nothing in the ledger and sends nothing to anyone.
 *
 * Runs daily under PM2 on the Mac mini (`cardiq-controls`, 07:45, after the
 * missing-charge watch). Writes ~/.check-reports/cardiq-controls.json, which AI
 * HQ's `needs-yes` list collects. A run that fails still writes a report saying so.
 *
 *   npx tsx scripts/controls-check.ts           # print only
 *   npx tsx scripts/controls-check.ts --all     # print every finding, with its rule
 *   npx tsx scripts/controls-check.ts --write   # print and save the report
 */
import { controlsReport, runControls, saveControls } from "../src/lib/controls/run";
import { runCheck } from "./check-job";

void runCheck("cardiq-controls", async (sb, lastGood) => {
  const now = new Date();
  const result = await runControls(sb, now);
  if (process.argv.includes("--all")) for (const f of result.findings) console.log(`[${f.rank} ${f.rule}] ${f.key}\n    ${f.text}`);
  const report = controlsReport(result, lastGood, now);
  if (process.argv.includes("--write")) await saveControls(sb, result, report);
  return report;
});
