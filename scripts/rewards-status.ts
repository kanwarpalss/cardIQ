/** Read-only status for people, scheduled agents and release checks. No secrets/codes printed. */
import { loadRewardsEnv, rewardsAdminClient } from "../src/lib/rewards/runtime";
import { loadRewardsState, rewardsReport } from "../src/lib/rewards/storage";
import { rewardsHealth } from "../src/lib/rewards/plan";
import { alertsAfterWalletDecisions } from "../src/lib/rewards/wallet-alerts";

async function main() {
  const args = process.argv.slice(2);
  if (args.some((a) => !["--json", "--help"].includes(a))) throw new Error("Use --json or --help");
  if (args.includes("--help")) { console.log("npm run rewards:status -- [--json] (read-only)"); return; }
  loadRewardsEnv();
  const sb = rewardsAdminClient();
  const { data: users, error } = await sb.from("user_settings").select("user_id");
  if (error || !users?.length) throw new Error(error?.message ?? "No account configured");
  for (const u of users) {
    const state = await loadRewardsState(sb, u.user_id);
    const report = rewardsReport(state), health = rewardsHealth(state, new Date());
    report.alerts = await alertsAfterWalletDecisions(sb, u.user_id, report.alerts);
    if (args.includes("--json")) console.log(JSON.stringify({ ...report, health }));
    else {
      console.log(`${health.ok ? "OK" : "ATTENTION"}: ${health.text}\n${report.summary}`);
      for (const alert of report.alerts) console.log(`[${alert.severity}] ${alert.title}\n  ${alert.detail}${alert.url ? `\n  ${alert.url}` : ""}`);
      for (const r of report.rules) console.log(`Rules: ${r.name} | last good ${r.checked_at ?? "never"} | ${r.error ?? "readable"}`);
      for (const c of report.coverage) console.log(`Coverage: ${c.name} | ${c.as_of ?? "unknown"} | ${c.message}`);
      for (const message of report.errors) console.log(`Problem: ${message}`);
    }
  }
}
main().catch((e) => { console.error(`[rewards status] ${(e as Error).message}`); process.exitCode = 1; });
