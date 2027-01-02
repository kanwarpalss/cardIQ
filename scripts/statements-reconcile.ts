/**
 * statements-reconcile.ts — compare card statements with cardIQ and add what's missing.
 *
 * Uses <dir>/parsed.json from statements-parse.ts. Only statements that balance
 * against their own printed totals are used. Purchases and refunds the statement
 * shows but cardIQ lacks are added. From CHECKED_SINCE every bank's fees are added
 * too, as one row a month (KP, 27 Dec 2026 for Axis, 1 Jan 2027 for the rest). Bill payments
 * and cashback are reported but never added. Every added row's gmail_message_id starts
 * with "stmt:", so they can be found or removed as a group.
 *
 * Each statement since CHECKED_SINCE is also recorded as checked, with anything on it KP
 * should see (src/lib/statements/checks.ts), which the daily controls check reads.
 *
 * With --remove-unbilled it also removes cardIQ rows a balanced statement proves
 * were never charged (planRemovals: second copies, released holds, declined or
 * receipt-only rows). Removed rows are backed up to <dir>/removed-<time>.json and
 * their emails recorded in excluded_messages (migration 023) first, so no
 * reprocess, backfill or wipe re-creates them.
 *
 * --family axis reads only that bank's statements; --since 2026-11-01 only those emailed from that day.
 *
 * READ-ONLY by default; writes <dir>/reconcile-report.json.
 * --apply also notes what the bank billed beside each alert. --spend-evidence-only
 * [--apply] does just that, without adding or removing rows.
 * Add --settled to include tips and holds billed at another figure. It lists
 * them; read the list before --apply, since those pairs rest on the merchant's name.
 * Run:  npx tsx scripts/statements-reconcile.ts --dir ~/.cardiq-statements [--remove-unbilled] [--apply]
 */
import { readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { config } from "dotenv";
config({ path: ".env.local" });

import { createClient } from "@supabase/supabase-js";
import { fmtRupees } from "../src/lib/format";
import { istDay } from "../src/lib/rewards/dates";
import { CHECKED_SINCE } from "../src/lib/statements/checks";
import { billedUpdates, compareStatements, defaultCard, isSpend, noteBilled, settle, type ReadStatement } from "../src/lib/statements/ledger";
import { emiNamesPurchase, followCovered, merchantsAgree, planRemovals, type DbTxn, type RemovalCandidate } from "../src/lib/statements/reconcile";

type Parsed = ReadStatement & { uid: number; file: string };

const APPLY = process.argv.includes("--apply");
const REMOVE = process.argv.includes("--remove-unbilled");
const SPEND_EVIDENCE_ONLY = process.argv.includes("--spend-evidence-only");
if (REMOVE && SPEND_EVIDENCE_ONLY) throw new Error("Choose either spend evidence or unbilled cleanup for this run.");
const dirIdx = process.argv.indexOf("--dir");
if (dirIdx < 0) throw new Error("Pass --dir <folder>");
const dir = process.argv[dirIdx + 1];

const familyIdx = process.argv.indexOf("--family");
const FAMILY = familyIdx < 0 ? null : process.argv[familyIdx + 1];
const sinceIdx = process.argv.indexOf("--since");
const SINCE = sinceIdx < 0 ? "" : process.argv[sinceIdx + 1];
if (sinceIdx >= 0 && !/^\d{4}-\d{2}-\d{2}$/.test(SINCE ?? "")) throw new Error("--since needs a day such as 2026-11-01");

async function main() {
  const everything = JSON.parse(readFileSync(join(dir, "parsed.json"), "utf8")) as Parsed[];
  const statements = everything.filter((s) => (!FAMILY || s.family === FAMILY) && istDay(s.date) >= SINCE);
  if (!statements.length) throw new Error(`No ${FAMILY ?? "card"} statements in ${dir}`);
  // Every statement on disk says which card numbers belong together, even those not compared this time.
  const printedTogether = everything.filter((s) => s.tie.ok).map((s) => s.cardLast4s);

  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data: settings, error: sErr } = await sb.from("user_settings").select("user_id").limit(1).single();
  if (sErr || !settings) throw new Error(`No user: ${sErr?.message}`);
  const uid = settings.user_id as string;

  const found = await compareStatements(sb, uid, statements, printedTogether, new Date());
  const { used, duplicates, rowById, txns, replaced, accountOf, lines, unplaced, fees, matches, second, missing, likelyDuplicates, neverCharged, checks } = found;
  const unreconciled = statements.filter((s) => !s.tie.ok);
  console.log(`Reissued-card accounts: ${replaced.map((a) => a.join("/")).join(", ")}`);

  if (SPEND_EVIDENCE_ONLY) {
    const settled = process.argv.includes("--settled");
    if (settled) for (const { txn, line } of second.repriced) console.log(`  settled: ${txn.day} ${rowById.get(txn.id)?.merchant} ${fmtRupees(txn.amount_inr)} -> ${line.date} ${line.description.slice(0, 40)} ${fmtRupees(line.amount)}`);
    const updates = billedUpdates(found, settled);
    console.log(`${used.length} balanced statements; ${updates.length} alert entries to annotate; ${missing.length} statement lines without a ledger entry.`);
    if (!APPLY) return;
    const saved = await noteBilled(sb, uid, updates);
    console.log(`Saved ${saved} statement evidence entries.`);
    return;
  }

  // ── Report ─────────────────────────────────────────────────────────────
  console.log(`Statements: ${statements.length} read, ${unreconciled.length} didn't balance (not used), ${duplicates.length} duplicate copies skipped, ${used.length} used.`);
  console.log(`Purchase/refund lines: ${lines.length}; already in cardIQ: ${matches.length}; missing: ${missing.length}.`);
  const how: Record<string, number> = {};
  for (const m of matches) how[m.how] = (how[m.how] ?? 0) + 1;
  console.log(`  matched by: ${JSON.stringify(how)} (+${second.latePosted.length} posted 4–10 days after the alert)`);
  console.log(`  one alert billed in parts: ${second.splitBilled.length} — not added.`);
  console.log(`  same purchase, bank settled a different amount (holds, tips): ${second.repriced.length} — not added, listed for review.`);

  const byCard = new Map<string, { lines: number; matched: number; missing: number; missingDebit: number; missingCredit: number; from: string; to: string }>();
  for (const l of lines) {
    const c = byCard.get(l.cardLast4) ?? { lines: 0, matched: 0, missing: 0, missingDebit: 0, missingCredit: 0, from: l.date, to: l.date };
    c.lines++;
    if (l.date < c.from) c.from = l.date;
    if (l.date > c.to) c.to = l.date;
    byCard.set(l.cardLast4, c);
  }
  for (const m of matches) byCard.get(m.line.cardLast4)!.matched++;
  for (const l of missing) {
    const c = byCard.get(l.cardLast4)!;
    c.missing++;
    if (l.direction === "debit") c.missingDebit += l.amount;
    else c.missingCredit += l.amount;
  }
  console.log("\nBy card (statement lines → already in cardIQ / missing):");
  for (const [card, c] of [...byCard].sort((a, b) => a[1].from.localeCompare(b[1].from))) {
    console.log(`  ${card}  ${c.from} → ${c.to}  ${String(c.lines).padStart(5)} lines  ${String(c.matched).padStart(5)} present  ${String(c.missing).padStart(5)} missing  (+${fmtRupees(c.missingDebit)} spend, ${fmtRupees(c.missingCredit)} refunds)`);
  }
  console.log("\nBank fees, one row a month:");
  for (const f of fees) console.log(`  ${f.cardLast4}  ${f.day}  ${fmtRupees(f.amount)}${f.direction === "credit" ? " back" : ""}  (${f.items.length} lines)`);
  if (!fees.length) console.log("  none");
  const unknownCards = new Map<string, number>(), otherKinds = new Map<string, { n: number; total: number }>();
  for (const u of unplaced) if (u.card) unknownCards.set(u.card, (unknownCards.get(u.card) ?? 0) + 1);
  for (const l of used.flatMap((s) => s.lines)) if (!isSpend(l)) otherKinds.set(l.kind, { n: (otherKinds.get(l.kind)?.n ?? 0) + 1, total: (otherKinds.get(l.kind)?.total ?? 0) + l.amount });
  const noCard = unplaced.filter((u) => !u.card).map(({ statement, line: l }) => `${statement.subject}: ${l.date} ${l.description} ${l.amount}`);
  for (const [printed, n] of unknownCards) console.log(`\n⚠ Statement card ${printed} isn't a card cardIQ knows: its ${n} lines were NOT compared or added.`);
  console.log("\nOther lines, by kind (fees are only added as the monthly rows above):");
  for (const [kind, k] of otherKinds) console.log(`  ${kind.padEnd(13)} ${String(k.n).padStart(5)} lines  ${fmtRupees(k.total)}`);
  if (noCard.length) console.log(`  no card number on statement: ${noCard.length} lines`);
  const noted = checks.flatMap((c) => c.concerns);
  console.log(`\nWorth a look on ${checks.length} statements since ${CHECKED_SINCE}:`);
  for (const c of noted) console.log(`  ${c.text}`);
  if (!noted.length) console.log("  nothing");
  const sum = (ts: DbTxn[]) => fmtRupees(ts.reduce((s, t) => s + t.amount_inr, 0));
  console.log(`\ncardIQ rows inside a statement's dates but not on it (listed for review, not changed):`);
  console.log(`  likely stored twice: ${likelyDuplicates.length} (${sum(likelyDuplicates)})`);
  console.log(`  bank never charged (declined, cancelled, or another card): ${neverCharged.length} (${sum(neverCharged)})`);

  writeFileSync(
    join(dir, "reconcile-report.json"),
    JSON.stringify(
      {
        unreconciled: unreconciled.map((s) => `${s.subject} (${s.date.slice(0, 10)})`),
        duplicates,
        missing: missing.map((l) => ({ card: l.cardLast4, date: l.date, direction: l.direction, amount: l.amount, foreign: l.foreign, description: l.description, statement: l.statement.subject, key: l.key })),
        approxMatches: matches.filter((m) => m.how === "foreign_inr_approx").map((m) => ({ line: `${m.line.cardLast4} ${m.line.date} ${m.line.amount} ${m.line.description}`, txn: rowById.get(m.txn.id) })),
        repriced: second.repriced.map((r) => ({ statement: `${r.line.cardLast4} ${r.line.date} ${r.line.amount} ${r.line.description}`, cardiq: rowById.get(r.txn.id) })),
        likelyDuplicates: likelyDuplicates.map((t) => rowById.get(t.id)),
        neverCharged: neverCharged.map((t) => rowById.get(t.id)),
        noCard,
      },
      null,
      1,
    ),
    { mode: 0o600 },
  );

  // ── Rows a balanced statement proves were never charged ───────────────────
  let removalPlan: ReturnType<typeof planRemovals> | null = null;
  if (REMOVE) {
    const statementDays = new Map<string, string[]>();
    for (const s of used) {
      for (const c of s.cardLast4s.length ? s.cardLast4s : [defaultCard(s.family)].filter((n): n is string => Boolean(n))) {
        statementDays.set(accountOf(c), [...(statementDays.get(accountOf(c)) ?? []), s.date.slice(0, 10)]);
      }
    }
    const emiLines = used.flatMap((s) =>
      s.lines.filter((l) => l.kind === "emi").map((l) => ({ ...l, account: accountOf(l.cardLast4 ?? defaultCard(s.family) ?? "?") })),
    );
    const dupIds = new Set(likelyDuplicates.map((t) => t.id));
    const candidateIds = new Set([...likelyDuplicates, ...neverCharged].map((t) => t.id));
    // Identical copies of one alert: the statement matched one of them arbitrarily.
    const twinsOf = (t: DbTxn) => txns.filter((x) => x.id !== t.id && !candidateIds.has(x.id) && x.card_last4 === t.card_last4 && x.day === t.day && x.txn_type === t.txn_type && x.amount_inr === t.amount_inr);
    const lookupIds = [...candidateIds, ...likelyDuplicates.flatMap((t) => twinsOf(t).map((x) => x.id))];
    const refsByTxn = new Map<string, string[]>();
    for (let i = 0; i < lookupIds.length; i += 200) {
      for (const table of ["orders", "vouchers"] as const) {
        const { data, error } = await sb.from(table).select("*").in("txn_id", lookupIds.slice(i, i + 200));
        if (error) throw new Error(`${table}: ${error.message}`);
        for (const r of data ?? []) refsByTxn.set(r.txn_id as string, [...(refsByTxn.get(r.txn_id as string) ?? []), String(r.order_ref ?? r.id)]);
      }
    }
    const candidates: RemovalCandidate[] = [...likelyDuplicates, ...neverCharged].map((t) => {
      const merchant = (rowById.get(t.id)?.merchant as string | null) ?? null;
      return {
        id: t.id,
        kind: dupIds.has(t.id) ? "duplicate" : "not_on_statement",
        account: accountOf(t.card_last4),
        day: t.day,
        direction: t.txn_type,
        amount: t.amount_inr,
        foreign: t.original_currency && t.original_currency !== "INR" && t.original_amount != null ? { currency: t.original_currency, amount: t.original_amount } : null,
        followCovered: followCovered(statementDays.get(accountOf(t.card_last4)) ?? [], t.day),
        emiEvidence: t.txn_type === "debit" && emiLines.some((l) => l.account === accountOf(t.card_last4) && l.date >= t.day && Date.parse(l.date) - Date.parse(t.day) <= 45 * 86400000 && (merchantsAgree(merchant, l.description) || emiNamesPurchase(merchant, l.description))),
      };
    });
    removalPlan = planRemovals(candidates);
    const txnById = new Map(txns.map((t) => [t.id, t]));

    // Which copy of a duplicate goes: first one whose order's payment was refunded
    // by a release being removed (that payment was cancelled), then one no order
    // points at, so KP's confirmed order links stay where they are.
    const cancelledRefs = new Set(removalPlan.remove.filter((x) => x.reason !== "second_copy" && txnById.get(x.id)?.txn_type === "credit").flatMap((x) => refsByTxn.get(x.id) ?? []));
    const removePreference = (id: string) => ((refsByTxn.get(id) ?? []).some((ref) => cancelledRefs.has(ref)) ? 3 : refsByTxn.has(id) ? 1 : 2);
    for (const x of removalPlan.remove) {
      if (x.reason !== "second_copy" || !dupIds.has(x.id)) continue;
      const pick = [x.id, ...twinsOf(txnById.get(x.id)!).map((t) => t.id)].sort((a, b) => removePreference(b) - removePreference(a))[0];
      if (pick !== x.id) x.id = pick;
    }
    const unlinkedOrders = removalPlan.remove.filter((x) => refsByTxn.has(x.id)).length;
    if (unlinkedOrders) console.log(`\n${unlinkedOrders} removed row(s) carry an order or voucher; run sync-orders-offline.ts afterwards to re-pair them.`);
    const describe = (id: string) => {
      const t = txnById.get(id)!;
      const r = rowById.get(id)!;
      return `${t.card_last4} ${t.day} ${t.txn_type === "credit" ? "credit" : "debit "} ${fmtRupees(t.amount_inr).padStart(13)}${t.original_currency && t.original_currency !== "INR" ? ` (${t.original_currency} ${t.original_amount})` : ""}  ${String(r.merchant ?? "").slice(0, 28)}  [${String(r.gmail_message_id).slice(0, 16)}]`;
    };
    console.log(`\nRemovals (statements prove these were never charged):`);
    for (const reason of ["second_copy", "hold_released", "not_charged"] as const) {
      const rs = removalPlan.remove.filter((x) => x.reason === reason);
      console.log(`  ${reason.padEnd(14)} ${String(rs.length).padStart(4)} rows  ${sum(rs.map((x) => txnById.get(x.id)!))}`);
      if (process.argv.includes("--list")) for (const x of rs) console.log(`      ${describe(x.id)}`);
    }
    console.log(`Kept: ${removalPlan.keep.length} (shown_as_emi = the real purchase; next_statement_missing = KP to review)`);
    for (const k of removalPlan.keep) console.log(`  ${k.reason.padEnd(22)} ${describe(k.id)}`);
  }

  if (!APPLY) {
    console.log("\nDry run: nothing written. Re-run with --apply to add the missing lines" + (REMOVE ? " and remove the rows above." : "."));
    return;
  }

  // ── Apply ──────────────────────────────────────────────────────────────
  const done = await settle(sb, sb, uid, found);
  console.log(`\nAdded ${done.added} new rows, noted ${done.billed} billed amounts and recorded ${checks.length} statements as checked.`);

  if (!removalPlan || removalPlan.remove.length === 0) return;
  // The exclusion list must exist first, or reprocess would re-create every removed row.
  const probe = await sb.from("excluded_messages").select("gmail_message_id").limit(1);
  if (probe.error) throw new Error(`Run supabase/migrations/023_excluded_messages.sql in the Supabase SQL Editor first (${probe.error.message}). Nothing was removed.`);

  const removeIds = removalPlan.remove.map((x) => x.id);
  const reasonOf = new Map(removalPlan.remove.map((x) => [x.id, x.reason]));
  const full: Record<string, unknown>[] = [];
  for (let i = 0; i < removeIds.length; i += 200) {
    const { data, error } = await sb.from("transactions").select("*").in("id", removeIds.slice(i, i + 200));
    if (error) throw new Error(`Backup read failed: ${error.message}. Nothing was removed.`);
    full.push(...(data ?? []));
  }
  if (full.length !== removeIds.length) throw new Error(`Backup found ${full.length} of ${removeIds.length} rows; cardIQ changed since this run read it. Nothing was removed.`);
  if (full.some((r) => String(r.gmail_message_id).startsWith("stmt:"))) throw new Error("A statement-sourced row was planned for removal; that is a bug. Nothing was removed.");
  const backup = join(dir, `removed-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  writeFileSync(backup, JSON.stringify(full.map((r) => ({ ...r, removal_reason: reasonOf.get(r.id as string) })), null, 1), { mode: 0o600 });
  console.log(`Backed up ${full.length} rows to ${backup}`);

  const exclusions = full.map((r) => ({
    user_id: uid,
    gmail_message_id: r.gmail_message_id as string,
    reason: `statement:${reasonOf.get(r.id as string)}`,
    detail: `${r.card_last4} ${istDay(r.txn_at as string)} ${r.txn_type} ${r.amount_inr}${r.original_currency !== "INR" ? ` ${r.original_currency} ${r.original_amount}` : ""}`,
  }));
  const { error: xErr } = await sb.from("excluded_messages").upsert(exclusions, { onConflict: "user_id,gmail_message_id" });
  if (xErr) throw new Error(`Recording exclusions failed: ${xErr.message}. Nothing was removed.`);

  let removed = 0;
  for (let i = 0; i < removeIds.length; i += 200) {
    const { data, error } = await sb.from("transactions").delete().in("id", removeIds.slice(i, i + 200)).not("gmail_message_id", "like", "stmt:%").select("id");
    if (error) throw new Error(`Removal failed after ${removed} rows: ${error.message}. Restore from ${backup} if needed.`);
    removed += data?.length ?? 0;
  }
  console.log(`Removed ${removed} of ${removeIds.length} planned rows; their emails are on the excluded list.`);
  if (removed !== removeIds.length) throw new Error("Fewer rows were removed than planned; check the backup file against cardIQ.");
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
