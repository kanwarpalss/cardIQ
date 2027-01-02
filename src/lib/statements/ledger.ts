// Compares opened card statements with cardIQ's ledger and adds what's missing.
// The one home for this: scripts/statements-reconcile.ts and the Statements screen
// (src/app/api/statements) both call it, so a charge can't be judged two ways.
//
// Only statements that balance against their own printed totals may add anything,
// and only purchases, refunds and the monthly fee row. Comparing writes nothing.

import type { SupabaseClient } from "@supabase/supabase-js";
import { BANK_EMAIL_SENDERS } from "../cards/registry";
import { categorizeFull } from "../categorize";
import { resolveTxnCategory } from "../category-taxonomy";
import { loadCategoryAliases } from "../category-taxonomy-store";
import { cleanMerchant } from "../merchant-clean";
import { allRows } from "../paginate";
import { privateDetails, reissuedCards } from "../private-details";
import { istDay } from "../rewards/dates";
import { checkRecord, CHECKED_SINCE, saveStatementChecks, type StatementCheck } from "./checks";
import { bankOf, feeMerchant } from "./families";
import type { ParsedStatement, StatementLine } from "./parse";
import {
  alertSpans, bankFeeRows, familiarMerchant, isBankFeeRow, isFee, matchLines, merchantsAgree, numberInUse, secondPass,
  statementLineKey, statementMerchant, type DbTxn, type PlacedLine, type StmtLineRef,
} from "./reconcile";

/** One statement PDF, opened and read. */
export type ReadStatement = ParsedStatement & { gmail_id: string; family: string; subject: string; /** When its email arrived. */ date: string };
type Row = {
  id: string; card_last4: string; amount_inr: unknown; txn_type: "debit" | "credit"; txn_at: string; original_currency: string | null; original_amount: unknown;
  merchant: string | null; category: string | null; subcategory: string | null; gmail_message_id: string; statement_amount_inr: unknown; statement_txn_on: string | null;
};
type Card = { id: string; last4: string; product_key: string };

const DAY = 86400000;
const dayAfter = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
// Citi statements never print the card number, and IDFC's 2023 ones omit it.
export const defaultCard = (family: string): string | undefined => (privateDetails().statementDefaults as Record<string, string>)[family];
/** What may be added line by line. Fees go in as one row a month; payments and cashback never do. */
export const isSpend = (l: StatementLine) => l.kind === "purchase" || l.kind === "refund";

/** Balanced statements, each used once: a forwarded copy of one already here would double every line. */
function withoutCopies(statements: ReadStatement[]) {
  const first = new Map<string, string>();
  const used: ReadStatement[] = [], duplicates: string[] = [];
  for (const s of statements.filter((x) => x.tie.ok).sort((a, b) => Number(a.family === "forwarded") - Number(b.family === "forwarded"))) {
    // The dates are what tell a copy from the next month: one fixed subscription gives every month the same totals.
    const print = [s.cardLast4s[0] ?? defaultCard(s.family), s.tie.totalDue, ...s.lines.map((l) => `${l.date} ${l.direction} ${l.amount}`)].join("|");
    const name = `${s.subject} (${s.date.slice(0, 10)})`, original = first.get(print);
    if (original && s.lines.length) duplicates.push(`${name} = copy of ${original}`);
    else {
      first.set(print, name);
      used.push(s);
    }
  }
  return { used, duplicates };
}

/** Card numbers that are one account: printed together on a statement, or replaced one by another. */
function cardAccounts(groups: (readonly string[])[]) {
  const sets = new Map<string, Set<string>>();
  for (const numbers of groups) {
    const all = new Set(numbers.flatMap((n) => [n, ...(sets.get(n) ?? [])]));
    for (const n of all) sets.set(n, all);
  }
  const members = (last4: string) => [...(sets.get(last4) ?? [last4])];
  return { members, accountOf: (last4: string) => members(last4)[0], replaced: [...new Set(sets.values())].filter((g) => g.size > 1).map((g) => [...g]) };
}

/** Everything cardIQ holds that a statement can be compared with. */
async function readLedger(sb: SupabaseClient, uid: string) {
  const [all, seen, cards] = await Promise.all([
    allRows<Row>((count) => sb.from("transactions")
      .select("id, card_last4, amount_inr, txn_type, txn_at, original_currency, original_amount, merchant, category, subcategory, gmail_message_id, statement_amount_inr, statement_txn_on", count)
      .eq("user_id", uid).order("id")),
    allRows<{ gmail_message_id: string; raw_from: string | null }>((count) => sb.from("gmail_seen_messages")
      .select("gmail_message_id, raw_from", count).eq("user_id", uid).not("txn_id", "is", null).order("gmail_message_id")),
    allRows<Card>((count) => sb.from("cards").select("id, last4, product_key", count).eq("user_id", uid).order("id")),
  ]);
  // Who sent each alert: when a bank alert and a merchant receipt both fit one
  // statement line, the bank's alert keeps it and the receipt is the leftover.
  const senderOf = new Map(seen.map((m) => [m.gmail_message_id, (m.raw_from ?? "").toLowerCase()]));
  const fromBank = (gmailId: string) => {
    const from = senderOf.get(gmailId);
    return from === undefined || BANK_EMAIL_SENDERS.some((bank) => from.includes(bank.toLowerCase()));
  };
  // By id, because a row can come back twice if the ledger grows while it is read.
  const rowById = new Map(all.filter((r) => !isBankFeeRow(r.gmail_message_id)).map((r) => [r.id, r]));
  const txns = [...rowById.values()].map((r): DbTxn => ({
    id: r.id, card_last4: r.card_last4, amount_inr: Number(r.amount_inr), txn_type: r.txn_type, day: istDay(r.txn_at),
    original_currency: r.original_currency, original_amount: r.original_amount == null ? null : Number(r.original_amount), fromBank: fromBank(r.gmail_message_id),
  }));
  return { rowById, txns, cards, heldFees: new Set(all.map((r) => r.gmail_message_id).filter(isBankFeeRow)) };
}

export type Comparison = Awaited<ReturnType<typeof compareStatements>>;

/**
 * Matches every statement line to a charge cardIQ holds. `printedTogether` lists card
 * numbers known to share a statement, beyond those on `statements` themselves.
 */
export async function compareStatements(sb: SupabaseClient, uid: string, statements: ReadStatement[], printedTogether: string[][], now: Date) {
  const { used, duplicates } = withoutCopies(statements);
  const { rowById, txns, cards, heldFees } = await readLedger(sb, uid);
  const { members, accountOf, replaced } = cardAccounts([...printedTogether, ...statements.filter((s) => s.tie.ok).map((s) => s.cardLast4s), ...reissuedCards()]);

  // ── Which card each line is on ────────────────────────────────────────────
  // A statement that prints no card number can only be the bank's one card, when there is just one.
  const onlyCard = (family: string) => {
    const mine = cards.filter((c) => bankOf(c.product_key) === family);
    return mine.length === 1 ? mine[0].last4 : undefined;
  };
  const cardOf = (s: ReadStatement, l?: StatementLine) => l?.cardLast4 ?? defaultCard(s.family) ?? onlyCard(s.family);
  const spans = alertSpans(txns);
  // Some statements print a number no alert ever uses (HDFC Swiggy). Every line on
  // one would look missing and be added a second time, so they are only reported.
  const known = (printed: string) => members(printed).some((n) => spans.has(n) || cards.some((c) => c.last4 === n));
  const placed: (PlacedLine & { statement: ReadStatement })[] = [];
  const unplaced: { statement: ReadStatement; line: StatementLine; /** Printed, but not one cardIQ knows. */ card?: string }[] = [];
  for (const statement of used) for (const line of statement.lines) {
    const printedCard = cardOf(statement, line);
    if (printedCard && known(printedCard)) placed.push({ ...line, statement, printedCard, cardLast4: numberInUse(members(printedCard), line.date, spans, printedCard) });
    else if (isSpend(line) || isFee(line)) unplaced.push({ statement, line, card: printedCard });
  }

  // ── Matching ──────────────────────────────────────────────────────────────
  const times = new Map<string, number>();
  const lines = placed.filter(isSpend).map((l) => {
    // The key uses the printed number so it never changes as cardIQ's data does.
    const same = [l.statement.gmail_id, l.printedCard, l.date, l.direction, l.amount.toFixed(2), l.description].join("|");
    times.set(same, (times.get(same) ?? 0) + 1);
    return { ...l, key: statementLineKey(l.statement.gmail_id, { ...l, cardLast4: l.printedCard }, times.get(same)!) };
  });
  // A charge an earlier statement already settled can't also be on one of these:
  // without this, last month's coffee could hide this month's identical one.
  const firstDay = new Map<string, string>();
  for (const l of lines) if (l.date < (firstDay.get(accountOf(l.cardLast4)) ?? "9999")) firstDay.set(accountOf(l.cardLast4), l.date);
  const open = txns.filter((t) => {
    const settledOn = rowById.get(t.id)!.statement_txn_on;
    return !settledOn || settledOn >= (firstDay.get(accountOf(t.card_last4)) ?? "");
  });
  const strict = matchLines(lines, open, accountOf);
  const second = secondPass(strict.unmatchedLines, strict.unmatchedTxns, (id) => rowById.get(id)?.merchant ?? null, accountOf);
  const matches = [...strict.matches, ...second.latePosted];
  const missing = second.unmatchedLines as typeof lines;
  const fees = used.flatMap((s) => {
    // Earlier statements stay as they were, so past years don't change.
    if (istDay(s.date) < CHECKED_SINCE || s.family === "forwarded") return [];
    return bankFeeRows(s.gmail_id, placed.filter((l) => l.statement === s)).map((f) => ({ ...f, merchant: feeMerchant(s.family), statement: s }));
  });

  // ── cardIQ rows inside a statement's dates that it doesn't contain ────────
  // The last few days of a period are left out: a charge made then often posts on the next statement.
  const spanOf = new Map(used.filter((s) => s.lines.length).map((s) => {
    const days = s.lines.map((l) => l.date).sort();
    return [s, { cards: s.cardLast4s.length ? s.cardLast4s : [cardOf(s)], from: days[0], to: dayAfter(days.at(-1)!, -3) }];
  }));
  const covers = (s: ReadStatement, t: DbTxn) => {
    const span = spanOf.get(s);
    return Boolean(span && t.day >= span.from && t.day <= span.to && span.cards.includes(t.card_last4));
  };
  const notOnStatement = second.unmatchedTxns.filter((t) => used.some((s) => covers(s, t)));
  // A second cardIQ row with the same card, day and amount as one the statement
  // confirmed is most likely the same alert stored twice.
  const sameCharge = (t: DbTxn) => `${t.card_last4}|${t.day}|${t.txn_type}|${t.amount_inr}`;
  const confirmed = new Set(matches.map((m) => sameCharge(m.txn)));
  const likelyDuplicates = notOnStatement.filter((t) => confirmed.has(sameCharge(t)));
  const neverCharged = notOnStatement.filter((t) => !confirmed.has(sameCharge(t)));

  // ── One record per recent statement: that it was read, and what on it KP should see ──
  const checks: StatementCheck[] = statements.filter((s) => istDay(s.date) >= CHECKED_SINCE && s.family !== "forwarded" && s.gmail_id).map((s) => {
    const printed = s.cardLast4s.length ? s.cardLast4s : [cardOf(s)].filter((c): c is string => Boolean(c));
    const mine = new Set(printed.map(accountOf)), received = istDay(s.date);
    // A row this statement itself added on an earlier run is still a charge no email mentioned.
    const ownRows = matches.filter((m) => rowById.get(m.txn.id)!.gmail_message_id.startsWith(`stmt:${s.gmail_id}:`)).map((m) => m.line);
    const addedNow = missing.filter((l) => l.statement === s);
    const skipped = unplaced.filter((u) => u.statement === s);
    return checkRecord({
      gmail_id: s.gmail_id, family: s.family, received_on: received, cards: printed, lines: s.lines, tie: s.tie,
      noCard: skipped.filter((u) => !u.card).length,
      unknownCards: [...new Set(skipped.flatMap((u) => u.card ?? []))],
      withoutAlert: [...addedNow, ...ownRows].filter((l) => l.direction === "debit").map((l) => ({ key: l.key, merchant: statementMerchant(l.merchant), amount: l.amount, date: l.date })),
      refundsMissing: neverCharged.filter((t) => t.txn_type === "credit" && covers(s, t))
        .map((t) => ({ id: t.id, merchant: rowById.get(t.id)!.merchant, amount: t.amount_inr, day: t.day })),
      knownCharges: txns.filter((t) => t.txn_type === "debit" && mine.has(accountOf(t.card_last4)) && t.day > dayAfter(received, -30) && t.day < received).length,
      added: addedNow.length + fees.filter((f) => f.statement === s && !heldFees.has(f.key)).length,
    }, now);
  });

  return { used, duplicates, cards, rowById, txns, replaced, accountOf, lines, unplaced, fees, matches, second, missing, likelyDuplicates, neverCharged, checks };
}

/** Adds the charges, refunds and monthly fee rows cardIQ lacks. Safe to repeat: each line has one fixed id. */
async function addMissing(sb: SupabaseClient, uid: string, c: Comparison): Promise<number> {
  const [mappings, aliases] = await Promise.all([
    allRows<{ raw_name: string; normalized_name: string | null; category: string | null; subcategory: string | null }>((count) =>
      sb.from("merchant_mappings").select("raw_name, normalized_name, category, subcategory", count).eq("user_id", uid).order("raw_name")),
    loadCategoryAliases(sb, uid),
  ]);
  const cardIds = new Map(c.cards.map((card) => [card.last4, card.id]));
  const mapped = new Map(mappings.map((m) => [m.raw_name.toLowerCase(), m]));
  const alerts = [...c.rowById.values()].filter((r) => !r.gmail_message_id.startsWith("stmt:")).map((r) => ({ ...r, day: istDay(r.txn_at) }));

  const printed = (l: StatementLine) => `${l.date} | ${l.description} | ${l.amount.toFixed(2)} ${l.direction === "credit" ? "Cr" : "Dr"}${l.foreign ? ` | ${l.foreign.currency} ${l.foreign.amount}` : ""}`;
  const row = (x: { key: string; cardLast4: string; day: string; amount: number; direction: "debit" | "credit"; statement: ReadStatement },
    filed: { merchant: string; category: string | null; subcategory: string | null }, raw_body: string, foreign?: StatementLine["foreign"]) => ({
    user_id: uid, card_id: cardIds.get(x.cardLast4) ?? null, card_last4: x.cardLast4, txn_type: x.direction,
    amount_inr: x.amount, original_currency: foreign?.currency ?? "INR", original_amount: foreign?.amount ?? x.amount, low_confidence: false,
    merchant: filed.merchant, category: filed.category, subcategory: filed.subcategory,
    // Statements give a day, not a time: noon IST keeps it on the right day in every view.
    txn_at: new Date(`${x.day}T12:00:00+05:30`).toISOString(),
    gmail_message_id: x.key, raw_subject: `Card statement: ${x.statement.subject}`, raw_body,
  });
  const payload = c.missing.map((l) => {
    const cleaned = cleanMerchant(statementMerchant(l.merchant));
    const familiar = familiarMerchant(l.merchant, l.date, alerts);
    const mapping = mapped.get(l.merchant.toLowerCase()) ?? (cleaned ? mapped.get(cleaned.toLowerCase()) : undefined);
    const merchant = mapping?.normalized_name ?? familiar?.merchant ?? cleaned ?? l.merchant;
    const filed = !mapping && familiar?.category ? familiar : resolveTxnCategory(mapping, categorizeFull(merchant), aliases);
    return row({ ...l, day: l.date }, { merchant, category: filed.category, subcategory: filed.subcategory }, `${printed(l)} — line from the card statement emailed ${l.statement.date.slice(0, 10)}`, l.foreign);
  });
  payload.push(...c.fees.map((f) => row(f, { merchant: f.merchant, ...resolveTxnCategory(mapped.get(f.merchant.toLowerCase()), categorizeFull(f.merchant), aliases) },
    [`${f.items.length} bank charges from the card statement emailed ${f.statement.date.slice(0, 10)}`, ...f.items.map(printed)].join("\n"))));

  if (!payload.length) return 0;
  // All or nothing: a statement with half its rows in would count as done. Only rows
  // that weren't there come back, so this counts what was really added.
  const { data, error } = await sb.from("transactions").upsert(payload, { onConflict: "user_id,gmail_message_id", ignoreDuplicates: true }).select("id");
  if (error) throw new Error(`No rows were added: ${error.message}`);
  return data?.length ?? 0;
}

/**
 * Brings cardIQ in line with what was compared. The order matters: a statement whose rows are
 * in no longer counts as waiting, so billed amounts go first, and it is marked checked last.
 * `records` is the client allowed to write the private record.
 */
export async function settle(sb: SupabaseClient, records: SupabaseClient, uid: string, c: Comparison): Promise<{ billed: number; added: number }> {
  const billed = await noteBilled(sb, uid, billedUpdates(c));
  const added = await addMissing(sb, uid, c);
  for (let attempt = 1; ; attempt++) {
    try {
      await saveStatementChecks(records, uid, c.checks);
      return { billed, added };
    } catch (e) {
      if (attempt === 3) throw e;
    }
  }
}

/**
 * The alerts whose billed amount and day a statement proves. `settled` also takes tips and
 * holds billed at another figure, which rest on the merchant's name alone.
 */
export function billedUpdates(c: Comparison, settled = false) {
  // Amount-only approximate FX and speculative hold repricing cannot
  // establish a billed amount for this particular alert.
  const repriced = settled ? c.second.repriced.map((r) => ({ ...r, how: "settled" as const })) : [];
  return [...c.matches, ...repriced].filter(({ txn, line, how }) => {
    const row = c.rowById.get(txn.id)!;
    return how !== "foreign_inr_approx" && !row.gmail_message_id.startsWith("stmt:") &&
      row.statement_amount_inr == null && row.statement_txn_on == null &&
      (how === "foreign" || txn.day === line.date ||
        merchantsAgree(row.merchant, line.description));
  });
}

/** Saves what the bank billed beside each alert. Never overwrites one already saved. */
export async function noteBilled(sb: SupabaseClient, uid: string, updates: ReturnType<typeof billedUpdates>): Promise<number> {
  let saved = 0;
  for (let i = 0; i < updates.length; i += 20) {
    const results = await Promise.all(updates.slice(i, i + 20).map(({ txn, line }) => sb.from("transactions")
      .update({ statement_amount_inr: line.amount, statement_txn_on: line.date })
      .eq("id", txn.id).eq("user_id", uid).is("statement_amount_inr", null).is("statement_txn_on", null)
      .select("id")));
    saved += results.reduce((sum, result) => sum + (result.data?.length ?? 0), 0);
    const failure = results.find(result => result.error);
    if (failure?.error) throw new Error(`Stopped after saving ${saved} evidence entries: ${failure.error.message}`);
  }
  return saved;
}
