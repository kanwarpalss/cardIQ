/**
 * refresh-prices.ts: keeps Points → Plan's typical prices up to date.
 *
 * Runs under PM2 on the Mac mini (ecosystem.config.cjs, "cardiq-prices"): once
 * a day, checking only places whose last good check is a month old, a few at a
 * time, so a failure is retried the next day and the cost stays in cents.
 *
 *   npx tsx scripts/refresh-prices.ts                       list what is due (read-only, free)
 *   npx tsx scripts/refresh-prices.ts --apply               check what is due and save it
 *   flags: --most N            places per run (default 4)
 *          --place hotel:SIN   check one place (or flight:BLR>SIN), due or not
 *          --model NAME        with --place and no --apply: try another model
 *          --dump FILE         with --place and no --apply: save what it read
 *
 * Daily runs leave a report in ~/.check-reports/cardiq-prices.json, which AI
 * HQ's `needs-yes` list collects, including when the run fails.
 *
 * --place without --apply looks the place up and prints the result, saving
 * nothing. It costs a few cents on the saved Anthropic key.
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
import Anthropic from "@anthropic-ai/sdk";
import { createClient } from "@supabase/supabase-js";
import { decrypt } from "../src/lib/crypto";
import { istDay } from "../src/lib/rewards/dates";
import { lookUpPrices } from "../src/lib/award-prices/lookup";
import { placeName } from "../src/lib/award-prices/places";
import { isRunning, loadRuns, placesDue, refreshPlace, type Place } from "../src/lib/award-prices/refresh";
import { pricesDidNotRun, pricesReport, type Checked } from "../src/lib/award-prices/report";
import type { CheckReport } from "../src/lib/gmail/charge-watch";

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const value = (flag: string) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
const MOST = Math.max(1, Math.min(20, Number(value("--most")) || 4));
const CHECK_TIMEOUT_MS = 5 * 60000;
const log = (...m: unknown[]) => console.log(`[prices ${new Date().toISOString()}]`, ...m);

const reportDir = process.env.CHECK_REPORTS_DIR || join(homedir(), ".check-reports");
const reportFile = join(reportDir, "cardiq-prices.json");
function lastGood(): string | null {
  try { return (JSON.parse(readFileSync(reportFile, "utf8")) as CheckReport).last_good ?? null; }
  catch { return null; } // first run, or an unreadable report
}
function saveReport(report: CheckReport) {
  mkdirSync(reportDir, { recursive: true });
  writeFileSync(`${reportFile}.tmp`, JSON.stringify(report, null, 2));
  renameSync(`${reportFile}.tmp`, reportFile);
}

function placeArg(): Place | null {
  const raw = value("--place");
  if (!raw) return null;
  const m = /^(flight|hotel):([^>]+(?:>[^>]+)?)$/.exec(raw);
  if (!m || (m[1] === "flight") !== m[2].includes(">")) throw new Error(`--place needs flight:BLR>SIN or hotel:SIN, got "${raw}"`);
  return { kind: m[1] as Place["kind"], place: m[2] };
}

async function main() {
  const only = placeArg();
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data: settings, error } = await sb.from("user_settings").select("user_id, anthropic_key_encrypted").limit(1).single();
  if (error || !settings) throw new Error(`no user_settings row: ${error?.message}`);
  const uid = settings.user_id as string;
  const claude = () => {
    if (!settings.anthropic_key_encrypted) throw new Error("no Anthropic key saved in cardIQ");
    return new Anthropic({ apiKey: decrypt(settings.anthropic_key_encrypted as string), maxRetries: 1 });
  };

  if (only && !APPLY) {
    const started = Date.now();
    const dump = value("--dump");
    const replies: unknown[] = [];
    const r = await lookUpPrices(claude(), { ...only, today: istDay(new Date()) }, {
      model: value("--model"), signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
      onReply: dump ? (blocks, pages) => { replies.push(blocks); writeFileSync(dump, JSON.stringify({ replies, pages: [...pages] }, null, 1)); } : undefined,
    });
    for (const p of r.prices) log(`${p.style.padEnd(7)} ${p.program.padEnd(14)} ${String(p.points).padStart(7)}  ${p.title}${p.detail ? `, ${p.detail}` : ""}${p.cash ? `  ${p.currency} ${p.cash}` : ""}  <${p.source_url}>  "${p.evidence.slice(0, 90)}"`);
    for (const why of r.rejected) log(`dropped: ${why}`);
    log(`${placeName(only.place)}: ${r.prices.length} kept, ${r.rejected.length} dropped, ${r.pages} pages, about $${r.costUsd.toFixed(3)}, ${Math.round((Date.now() - started) / 1000)}s. Nothing saved.`);
    return;
  }

  const runs = await loadRuns(sb, uid);
  const due = only ? [only] : placesDue(runs, Date.now()).filter((p) => !runs.some((r) => r.kind === p.kind && r.place === p.place && isRunning(r, Date.now())));
  if (!APPLY) {
    log(`${due.length} due: ${due.map((p) => `${p.kind} ${placeName(p.place)}`).join(", ") || "nothing"}. Add --apply to check ${Math.min(MOST, due.length)} of them.`);
    return;
  }
  const client = claude();
  let cost = 0;
  const checked: Checked[] = [];
  const batch = due.slice(0, MOST);
  for (const place of batch) {
    const r = await refreshPlace(sb, client, uid, place, only ? "button" : "monthly", { signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) });
    cost += r.costUsd;
    checked.push({ name: `${place.kind === "hotel" ? "hotels in " : ""}${placeName(place.place)}`, ok: r.ok, summary: r.summary });
    log(`${r.ok ? "ok" : "FAILED"} ${place.kind} ${placeName(place.place)}: ${r.summary}`);
  }
  const report = pricesReport(checked, due.length - batch.length, lastGood(), new Date());
  log(`${report.summary} About $${cost.toFixed(3)}.`);
  if (!only) saveReport(report);
  if (!report.ok) process.exitCode = 1;
}

main().catch((e) => {
  const message = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e);
  log("FAILED:", message);
  if (APPLY && !value("--place")) saveReport(pricesDidNotRun(message, lastGood(), new Date()));
  process.exit(1);
});
