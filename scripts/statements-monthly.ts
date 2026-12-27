/**
 * statements-monthly.ts — add a new Axis statement's fees and refunds to cardIQ.
 *
 * One command for the whole monthly job: find the statement email, save its PDF,
 * unlock it (KP types the two answers, which are never stored), check that it
 * balances, then add only what the bank's alerts never carried.
 * Safe to run twice: a statement already added is skipped.
 *
 * Only cards whose fees are already tracked are read (`:fees:` rows).
 *
 * Run it yourself in a terminal:  npm run statements
 */
import { spawnSync } from "child_process";
import { mkdirSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });

import { createClient } from "@supabase/supabase-js";
import { isBankFeeRow } from "../src/lib/statements/reconcile";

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
  const { data, error } = await sb.from("transactions").select("card_last4, gmail_message_id").like("gmail_message_id", "stmt:%:fees:%");
  if (error) throw new Error(error.message);
  const endings = [...new Set((data ?? []).filter((r) => isBankFeeRow(r.gmail_message_id)).map((r) => `XX${String(r.card_last4).slice(-2)}`))];
  if (!endings.length) throw new Error("No card has its statement fees tracked yet, so there is nothing to look for.");

  mkdirSync(dir, { recursive: true, mode: 0o700 });
  step("1 of 4  Looking for new Axis statements…", "statements-inventory.ts", ["--out", join(dir, "inventory.json"), "--newer", "60d"]);
  step("2 of 4  Saving them…", "statements-download.ts", ["--dir", dir, "--family", "axis", "--subject", endings.join(",")]);
  step("3 of 4  Unlocking. What you type is hidden and never saved.", "statements-unlock.ts", ["--dir", dir], true);
  step("        Reading them…", "statements-parse.ts", ["--dir", dir]);
  step("4 of 4  Adding what cardIQ is missing…", "statements-reconcile.ts", ["--dir", dir, "--family", "axis", "--apply"], true);
  step("        Noting what the bank billed for charges cardIQ already had…", "statements-reconcile.ts", ["--dir", dir, "--family", "axis", "--spend-evidence-only", "--apply"], true);
}

main().catch((e) => {
  console.error(`\n${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
