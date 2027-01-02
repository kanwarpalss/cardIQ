/**
 * statements-monthly.ts — check every bank's new card statements against cardIQ.
 *
 * One command for the whole monthly job: find the statement emails nobody has
 * checked, save their PDFs, unlock them (KP types the answers, which are never
 * stored), check that each balances, add what the bank's alerts never carried,
 * and record each statement as checked. Safe to run twice: a statement already
 * checked is skipped.
 *
 * Run it yourself in a terminal:  npm run statements
 *   npm run statements -- --list   only say which statements are waiting
 */
import { spawnSync } from "child_process";
import { mkdirSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });

import { createClient } from "@supabase/supabase-js";
import { statementRowIds } from "../src/lib/gmail/charge-watch";
import { mailboxOf } from "../src/lib/gmail/mailbox";
import { CHECKED_SINCE, loadStatementChecks, waitingStatements } from "../src/lib/statements/checks";
import { cardStatementMails } from "../src/lib/statements/statement-mail";

const dir = join(homedir(), ".cardiq-statements");

function step(label: string, script: string, args: string[], show = false) {
  console.log(`\n${label}`);
  const run = spawnSync(process.execPath, ["--import", "tsx", `scripts/${script}`, ...args], { stdio: show ? "inherit" : ["ignore", "pipe", "pipe"], encoding: "utf8" });
  if (run.status !== 0) {
    if (!show) console.error(`${run.stdout ?? ""}${run.stderr ?? ""}`.trim());
    throw new Error(`Stopped at "${label}". Nothing after this step ran.`);
  }
}

async function main() {
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data: settings, error } = await sb.from("user_settings").select("user_id").not("gmail_app_password_encrypted", "is", null).limit(1).single();
  if (error || !settings) throw new Error(`No mailbox is connected: ${error?.message ?? "no user"}`);
  const uid = settings.user_id as string;
  const box = await mailboxOf(sb, uid);
  if (!box) throw new Error("Gmail isn't connected, so there is nowhere to look for statements.");

  console.log("1 of 4  Looking for statements nobody has checked…");
  const look = async () => {
    const [mails, checks, rowIds] = await Promise.all([cardStatementMails(box.user, box.pass), loadStatementChecks(sb, uid), statementRowIds(sb, uid)]);
    return waitingStatements(mails, checks, rowIds);
  };
  const waiting = await look();
  for (const w of waiting) console.log(`        ${w.received_on}  ${w.label}`);
  if (!waiting.length) return console.log("        None. Every statement since November is checked.");
  if (process.argv.includes("--list")) return;

  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const days = Math.ceil((Date.now() - Date.parse(waiting[0].received_on)) / 86400000) + 2;
  step(`2 of 4  Saving ${waiting.length}…`, "statements-inventory.ts", ["--out", join(dir, "inventory.json"), "--newer", `${days}d`]);
  step("        …", "statements-download.ts", ["--dir", dir, "--ids", waiting.map((w) => w.id).join(",")]);
  step("3 of 4  Unlocking. What you type is hidden and never saved.", "statements-unlock.ts", ["--dir", dir], true);
  step("        Reading them…", "statements-parse.ts", ["--dir", dir]);
  const recent = ["--dir", dir, "--since", CHECKED_SINCE, "--apply"];
  step("4 of 4  Adding what cardIQ is missing…", "statements-reconcile.ts", recent, true);
  step("        Noting what the bank billed for charges cardIQ already had…", "statements-reconcile.ts", [...recent, "--spend-evidence-only"], true);

  const left = await look();
  console.log(left.length
    ? `\nStill not checked, because they stayed locked: ${left.map((w) => `${w.label} (${w.received_on})`).join(", ")}. Run this again when you have their passwords.`
    : "\nEvery statement since November is now checked.");
}

main().catch((e) => {
  console.error(`\n${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
