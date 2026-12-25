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
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "fs";
import { homedir } from "os";
import { join } from "path";
const envPath = join(process.cwd(), ".env.local");
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    const m = /^\s*([A-Z_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
import { createClient } from "@supabase/supabase-js";
import { buildReport, failureReport, runChargeWatch, windowFor, type CheckReport } from "../src/lib/gmail/charge-watch";

const args = process.argv.slice(2);
const dir = process.env.CHECK_REPORTS_DIR || join(homedir(), ".check-reports");
const file = join(dir, "cardiq-charge-watch.json");

function previousLastGood(): string | null {
  try {
    return (JSON.parse(readFileSync(file, "utf8")) as CheckReport).last_good ?? null;
  } catch {
    return null; // first run, or an unreadable report: fall back to the normal window
  }
}

function finish(report: CheckReport) {
  console.log(`${report.ok ? "OK" : "FAILED"} ${report.ran_at} ${report.summary}`);
  for (const i of report.items) console.log(` - ${i.text}`);
  if (args.includes("--write")) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${file}.tmp`, JSON.stringify(report, null, 2));
    renameSync(`${file}.tmp`, file);
  }
  if (!report.ok) process.exitCode = 1;
}

// A stalled connection once left this waiting 20 minutes with nothing written
// (25 Dec 2026). One request gets a minute; the whole run gets ten.
const REQUEST_MS = 60_000;
const RUN_MS = Number(process.env.CHARGE_WATCH_RUN_MS) || 600_000;
const boundedFetch: typeof fetch = (input, init) => {
  const limit = AbortSignal.timeout(REQUEST_MS);
  return fetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, limit]) : limit });
};

async function main() {
  const lastGood = previousLastGood();
  const deadline = setTimeout(() => {
    finish(failureReport(`still running after ${Math.round(RUN_MS / 1000)} seconds, so it was stopped`, lastGood, new Date()));
    process.exit(1);
  }, RUN_MS);
  try {
    const asked = args.includes("--days") ? Number(args[args.indexOf("--days") + 1]) : NaN;
    const days = Number.isInteger(asked) && asked > 0 ? asked : windowFor(lastGood, Date.now());
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new Error("the database settings are missing from .env.local");
    const sb = createClient(url, key, { global: { fetch: boundedFetch } });
    finish(buildReport(await runChargeWatch(sb, days), lastGood, new Date()));
  } catch (e) {
    finish(failureReport((e as Error).message, lastGood, new Date()));
  } finally {
    clearTimeout(deadline);
  }
}

main();
