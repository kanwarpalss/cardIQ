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
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });

import { createClient } from "@supabase/supabase-js";
import { controlsFailure, controlsReport, runControls, saveControls, type ControlsReport } from "../src/lib/controls/run";

const args = process.argv.slice(2);
const dir = process.env.CHECK_REPORTS_DIR || join(homedir(), ".check-reports");
const file = join(dir, "cardiq-controls.json");

function previousLastGood(): string | null {
  if (!existsSync(file)) return null;
  try {
    return (JSON.parse(readFileSync(file, "utf8")) as ControlsReport).last_good ?? null;
  } catch (e) {
    console.warn("The last report couldn't be read:", e instanceof Error ? e.message : e);
    return null;
  }
}

function finish(report: ControlsReport) {
  console.log(`${report.ok ? "OK" : "FAILED"} ${report.ran_at} ${report.summary}`);
  for (const i of report.items) console.log(` - ${i.text}`);
  if (args.includes("--write")) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${file}.tmp`, JSON.stringify(report, null, 2), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  }
  if (!report.ok) process.exitCode = 1;
}

// One request gets a minute; the whole run gets ten, so a stalled connection can't leave it silent.
const REQUEST_MS = 60_000;
const RUN_MS = Number(process.env.CONTROLS_RUN_MS) || 600_000;
const boundedFetch: typeof fetch = (input, init) => {
  const limit = AbortSignal.timeout(REQUEST_MS);
  return fetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, limit]) : limit });
};

async function main() {
  const lastGood = previousLastGood();
  const deadline = setTimeout(() => {
    finish(controlsFailure(`still running after ${Math.round(RUN_MS / 1000)} seconds, so it was stopped`, lastGood, new Date()));
    process.exit(1);
  }, RUN_MS);
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new Error("the database settings are missing from .env.local");
    const sb = createClient(url, key, { global: { fetch: boundedFetch } });
    const now = new Date();
    const result = await runControls(sb, now);
    if (args.includes("--all")) for (const f of result.findings) console.log(`[${f.rank} ${f.rule}] ${f.key}\n    ${f.text}`);
    const report = controlsReport(result, lastGood, now);
    if (args.includes("--write")) await saveControls(sb, result, report);
    finish(report);
  } catch (e) {
    finish(controlsFailure(e instanceof Error ? e.message : String(e), lastGood, new Date()));
  } finally {
    clearTimeout(deadline);
  }
}

main().then(() => process.exit());
