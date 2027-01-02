/**
 * check-job.ts — runs one daily check and leaves its report in ~/.check-reports, where
 * AI HQ's `needs-yes` list collects it. Used by charge-watch.ts, controls-check.ts and
 * refresh-prices.ts; not run by itself.
 *
 * A stalled connection once left a check waiting 20 minutes with nothing written
 * (25 Dec 2026), so one request gets a minute and the whole run gets ten.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { didNotRun, type CheckReport } from "../src/lib/check-report";

const dir = process.env.CHECK_REPORTS_DIR || join(homedir(), ".check-reports");
const REQUEST_MS = 60_000;
const RUN_MS = Number(process.env.CHECK_RUN_MS) || 600_000;

/** When this check last worked, or null before its first run or if its report can't be read. */
export function lastGood(check: string): string | null {
  try {
    return (JSON.parse(readFileSync(join(dir, `${check}.json`), "utf8")) as CheckReport).last_good ?? null;
  } catch {
    return null;
  }
}

export function saveReport(report: CheckReport) {
  const file = join(dir, `${report.check}.json`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(report, null, 2), { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
}

const boundedFetch: typeof fetch = (input, init) => {
  const limit = AbortSignal.timeout(REQUEST_MS);
  return fetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, limit]) : limit });
};

/** Runs the check, prints its report and, with --write, saves it. Always ends the process. */
export async function runCheck(check: string, job: (sb: SupabaseClient, lastGood: string | null) => Promise<CheckReport>): Promise<never> {
  const before = lastGood(check);
  const finish = (report: CheckReport): never => {
    console.log(`${report.ok ? "OK" : "FAILED"} ${report.ran_at} ${report.summary}`);
    for (const i of report.items) console.log(` - ${i.text}`);
    if (process.argv.includes("--write")) saveReport(report);
    process.exit(report.ok ? 0 : 1);
  };
  const failed = (why: string) => finish(didNotRun(check, why, before, new Date()));
  setTimeout(() => failed(`still running after ${Math.round(RUN_MS / 1000)} seconds, so it was stopped`), RUN_MS);
  let report: CheckReport;
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new Error("the database settings are missing from .env.local");
    report = await job(createClient(url, key, { global: { fetch: boundedFetch } }), before);
  } catch (e) {
    return failed(e instanceof Error ? e.message : String(e));
  }
  return finish(report);
}
