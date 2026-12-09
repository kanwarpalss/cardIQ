/** Daily rewards updater. Dry-run by default; hourly PM2 wakeups retry partial runs. */
import { mkdir, open, stat, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir, homedir } from "node:os";
import { decrypt } from "../src/lib/crypto";
import { ImapSource } from "../src/lib/gmail/mail-source";
import { dailyDue } from "../src/lib/rewards/dates";
import { ensureRewardsBucket, loadRewardsState, saveRewardsState } from "../src/lib/rewards/storage";
import { loadRewardsEnv, rewardsAdminClient } from "../src/lib/rewards/runtime";
import { seedStatementEvidence } from "../src/lib/rewards/statements";
import { allRows, syncRewards } from "../src/lib/rewards/sync";

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply"), force = args.includes("--force"), seed = args.includes("--statement-links");
  const flags = new Set(["--apply", "--force", "--statement-links", "--force-rules", "--help", "--limit", "--preview"]);
  let limit = 300;
  for (let i = 0; i < args.length; i++) {
    if (!flags.has(args[i])) throw new Error(`Unknown option ${args[i]}`);
    if (args[i] === "--limit") {
      const value = args[++i];
      if (!value || !/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 5000) throw new Error("--limit must be 1–5000");
      limit = Number(value);
    }
  }
  if (args.includes("--help")) {
    console.log("npm run rewards:sync -- [--apply] [--force] [--force-rules] [--limit 300] [--statement-links]\nDry-run by default. --statement-links reads existing unlocked text only. Never opens a statement PDF.");
    return;
  }
  loadRewardsEnv();
  const sb = rewardsAdminClient();
  const { data: users, error } = await sb.from("user_settings").select("user_id,gmail_user,gmail_app_password_encrypted");
  if (error || !users?.length) throw new Error(`Rewards settings: ${error?.message ?? "no configured user"}`);
  if (apply) await ensureRewardsBucket(sb);
  let failed = false;
  for (const user of users) {
    const state = await loadRewardsState(sb, user.user_id);
    const now = new Date();
    const unfinished = !!state.started_at && (!state.finished_at || state.started_at > state.finished_at);
    if (!force && !seed && apply && !dailyDue(state.last_success_at, now, !!state.errors.length || state.pending > 0 || unfinished)) {
      console.log("Daily rewards check already completed today"); continue;
    }
    const lockDir = join(tmpdir(), "cardiq-rewards-locks");
    await mkdir(lockDir, { recursive: true, mode: 0o700 });
    const lockPath = join(lockDir, `${user.user_id}.lock`);
    let lock;
    try { lock = await open(lockPath, "wx", 0o600); }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      const age = now.getTime() - (await stat(lockPath)).mtimeMs;
      if (age < 2 * 3600000) { console.log("Another rewards check owns the lock"); continue; }
      await unlink(lockPath); lock = await open(lockPath, "wx", 0o600);
    }
    let imap: ImapSource | undefined;
    try {
      await lock.writeFile(`${process.pid}\n${now.toISOString()}\n`);
      if (apply && !state.started_at) {
        const folder = join(homedir(), ".cardiq-backups", "rewards");
        const tables = ["loyalty_accounts", "reward_balances", "vouchers", "orders"];
        const rows = await Promise.all(tables.map((table) => allRows(sb, table, "*", user.user_id)));
        await mkdir(folder, { recursive: true, mode: 0o700 });
        await writeFile(join(folder, `${user.user_id}-${now.toISOString().replace(/:/g, "-")}.json`),
          JSON.stringify(Object.fromEntries(tables.map((table, i) => [table, rows[i]]))), { flag: "wx", mode: 0o600 });
        console.log("Initial rewards baseline backed up privately");
      }
      state.started_at = now.toISOString(); state.finished_at = null;
      if (apply) await saveRewardsState(sb, state); // a crash leaves an observable unfinished run
      if (seed) console.log(await seedStatementEvidence(sb, state, apply));
      const mailUser = user.gmail_user ?? (users.length === 1 ? process.env.GMAIL_USER : undefined);
      const pass = user.gmail_app_password_encrypted ? decrypt(user.gmail_app_password_encrypted)
        : users.length === 1 ? process.env.GMAIL_APP_PASSWORD : undefined;
      if (!mailUser || !pass) throw new Error("Read-only Gmail connection is missing; save it in Cards → Settings");
      imap = new ImapSource(mailUser, pass);
      await syncRewards({ sb, imap, state, apply, now, limit, forceRules: args.includes("--force-rules"),
        preview: args.includes("--preview") ? (row) => console.log(`PROPOSED_VOUCHER ${JSON.stringify(row)}`) : undefined,
        log: (s) => console.log(`[rewards] ${s}`) });
      if (args.includes("--preview")) {
        for (const key of [...new Set(state.readings.map((r) => r.program))]) {
          const r = state.readings.filter((r) => r.program === key && r.balance != null)
            .sort((a, b) => b.as_of.localeCompare(a.as_of) || b.source.at.localeCompare(a.source.at))[0];
          if (r) console.log(`BALANCE_SOURCE ${JSON.stringify({ program: key, balance: r.balance, as_of: r.as_of, expiry: r.expires_on ?? "not stated", source: r.source.id })}`);
        }
      }
      if (apply) await saveRewardsState(sb, state);
      if (state.errors.length || state.pending) {
        for (const message of state.errors) console.error(`[rewards] ${message}`);
        failed = true;
      }
      console.log(apply ? "Rewards audit saved privately" : "Dry run: no database or audit changes saved");
    } catch (e) {
      state.errors.push((e as Error).message); state.finished_at = new Date().toISOString();
      if (apply) await saveRewardsState(sb, state);
      console.error(`[rewards] ${(e as Error).message}`); failed = true;
    } finally {
      try { await imap?.close(); } finally { await lock.close(); await unlink(lockPath); }
    }
  }
  if (failed) process.exitCode = 1;
}
main().catch((e) => { console.error(`[rewards] FAILED: ${(e as Error).message}`); process.exitCode = 1; });
