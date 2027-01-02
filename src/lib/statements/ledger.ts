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
import { privateDetails, reissuedCards } from "../private-details";
import { checkRecord, CHECKED_SINCE, type StatementCheck } from "./checks";
import { feeMerchant } from "./families";
import type { ParsedStatement, StatementLine } from "./parse";
import {
  alertSpans, bankFeeRows, familiarMerchant, isBankFeeRow, matchLines, merchantsAgree, numberInUse, secondPass,
  statementLineKey, statementMerchant, type DbTxn, type StmtLineRef,
} from "./reconcile";

/** One statement PDF, opened and read. */
export type ReadStatement = ParsedStatement & { gmail_id: string; family: string; subject: string; /** When its email arrived. */ date: string };
type Row = Record<string, unknown>;

// Citi statements never print the card number, and IDFC's 2023 ones omit it.
export const defaultCard = (family: string): string | undefined => (privateDetails().statementDefaults as Record<string, string>)[family];
const ADDABLE = new Set(["purchase", "refund"]);
const PAGE = 1000;

export const istDay = (iso: string) => new Date(Date.parse(iso) + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

export type Comparison = Awaited<ReturnType<typeof compareStatements>>;

/**
 * Matches every statement line to a charge cardIQ holds. `printedTogether` lists card
 * numbers known to share a statement, beyond those on `statements` themselves.
 */
export async function compareStatements(sb: SupabaseClient, uid: string, statements: ReadStatement[], printedTogether: string[][], now: Date) {
  const unreconciled = statements.filter((s) => !s.tie.ok);

  // A forwarded copy of a statement already received directly would double every line.
  const seenTotals = new Map<string, string>();
  const used: ReadStatement[] = [];
  const duplicates: string[] = [];
  for (const s of statements.filter((x) => x.tie.ok).sort((a, b) => Number(a.family === "forwarded") - Number(b.family === "forwarded"))) {
    const card = s.cardLast4s[0] ?? defaultCard(s.family) ?? "?";
    const sig = `${card}|${s.tie.previous}|${s.tie.totalDue}|${s.tie.debits}|${s.tie.credits}`;
    if (seenTotals.has(sig)) {
      duplicates.push(`${s.subject} (${s.date.slice(0, 10)}) = copy of ${seenTotals.get(sig)}`);
      continue;
    }
    seenTotals.set(sig, `${s.subject} (${s.date.slice(0, 10)})`);
    used.push(s);
  }

  const readRows = async () => {
    const rows: Row[] = [];
    const heldFees = new Set<string>();
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await sb
        .from("transactions")
        .select("id, card_last4, amount_inr, txn_type, txn_at, original_currency, original_amount, merchant, category, subcategory, gmail_message_id, statement_amount_inr, statement_txn_on")
        .eq("user_id", uid)
        .order("id")
        .range(from, from + PAGE - 1);
      if (error) throw new Error(error.message);
      for (const r of (data as unknown as Row[] | null) ?? []) {
        if (isBankFeeRow(String(r.gmail_message_id))) heldFees.add(String(r.gmail_message_id));
        else rows.push(r);
      }
      if (!data || data.length < PAGE) return { rows, heldFees };
    }
  };
  // Who sent each alert: when a bank alert and a merchant receipt both fit one
  // statement line, the bank's alert keeps it and the receipt is the leftover.
  const readSenders = async () => {
    const senderOf = new Map<string, string>();
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await sb.from("gmail_seen_messages").select("gmail_message_id, raw_from").eq("user_id", uid).not("txn_id", "is", null).order("gmail_message_id").range(from, from + PAGE - 1);
      if (error) throw new Error(error.message);
      for (const s of data ?? []) senderOf.set(s.gmail_message_id as string, String(s.raw_from ?? "").toLowerCase());
      if (!data || data.length < PAGE) return senderOf;
    }
  };
  const [{ rows, heldFees }, senderOf, cardsRes] = await Promise.all([readRows(), readSenders(), sb.from("cards").select("id, last4, product_key").eq("user_id", uid)]);
  if (cardsRes.error) throw new Error(cardsRes.error.message);
  const cards = (cardsRes.data ?? []) as { id: string; last4: string; product_key: string }[];
  // A statement that prints no card number can only be the bank's one card, when there is just one.
  const onlyCard = (family: string) => {
    const mine = cards.filter((c) => c.product_key.split("_")[0] === family);
    return mine.length === 1 ? mine[0].last4 : undefined;
  };
  const cardOf = (s: ReadStatement, l?: StatementLine) => l?.cardLast4 ?? defaultCard(s.family) ?? onlyCard(s.family);
  const fromBank = (gmailId: string) => {
    const from = senderOf.get(gmailId);
    return from === undefined || BANK_EMAIL_SENDERS.some((s) => from.includes(s.toLowerCase()));
  };
  const txns: DbTxn[] = rows.map((r) => ({
    id: r.id as string,
    card_last4: r.card_last4 as string,
    amount_inr: Number(r.amount_inr),
    txn_type: r.txn_type as "debit" | "credit",
    day: istDay(r.txn_at as string),
    original_currency: (r.original_currency as string | null) ?? null,
    original_amount: r.original_amount == null ? null : Number(r.original_amount),
    fromBank: fromBank(r.gmail_message_id as string),
  }));

  // Reissued cards: numbers printed together on one statement are one account,
  // plus the replacement-card chains that never share a statement.
  const parent = new Map<string, string>();
  const find = (a: string): string => (parent.get(a) ?? a) === a ? a : find(parent.get(a)!);
  const union = (a: string, b: string) => {
    for (const n of [a, b]) if (!parent.has(n)) parent.set(n, n);
    if (find(a) !== find(b)) parent.set(find(a), find(b));
  };
  for (const group of [...printedTogether, ...statements.filter((x) => x.tie.ok).map((s) => s.cardLast4s), ...reissuedCards()]) {
    for (const n of group.slice(1)) union(group[0], n);
  }
  const accountOf = (last4: string) => find(last4);
  const members = (last4: string) => [...new Set([last4, ...[...parent.keys()].filter((k) => find(k) === find(last4))])];
  const spans = alertSpans(txns);
  const registered = new Set(cards.map((c) => c.last4));
  // Some statements print a number no alert ever uses (HDFC Swiggy). Every line on
  // one would look missing and be added a second time, so they are only reported.
  const known = (printed: string) => members(printed).some((n) => registered.has(n) || spans.has(n));

  const lines: (StmtLineRef & { statement: ReadStatement; printedCard: string })[] = [];
  const noCard: string[] = [];
  const unknownCards = new Map<string, number>();
  const otherKinds = new Map<string, { n: number; total: number }>();
  for (const s of used) {
    const occurrences = new Map<string, number>();
    for (const l of s.lines) {
      const printed = cardOf(s, l);
      if (!ADDABLE.has(l.kind)) {
        const k = otherKinds.get(l.kind) ?? { n: 0, total: 0 };
        otherKinds.set(l.kind, { n: k.n + 1, total: k.total + l.amount });
        continue;
      }
      if (!printed) {
        noCard.push(`${s.subject}: ${l.date} ${l.description} ${l.amount}`);
        continue;
      }
      if (!known(printed)) {
        unknownCards.set(printed, (unknownCards.get(printed) ?? 0) + 1);
        continue;
      }
      // The key uses the printed number so it never changes as cardIQ's data does.
      const base = [printed, l.date, l.direction, l.amount.toFixed(2), l.description].join("|");
      const n = (occurrences.get(base) ?? 0) + 1;
      occurrences.set(base, n);
      const cardLast4 = numberInUse(members(printed), l.date, spans, printed);
      lines.push({ ...l, cardLast4, printedCard: printed, key: statementLineKey(s.gmail_id, { ...l, cardLast4: printed }, n), statement: s });
    }
  }
  const fees = used.flatMap((s) => {
    // Earlier statements stay as they were, so past years don't change.
    if (istDay(s.date) < CHECKED_SINCE || s.family === "forwarded") return [];
    const billed = s.lines.flatMap((l) => {
      const printed = cardOf(s, l);
      return printed && known(printed) ? [{ ...l, cardLast4: numberInUse(members(printed), l.date, spans, printed) }] : [];
    });
    return bankFeeRows(s.gmail_id, billed).map((f) => ({ ...f, merchant: feeMerchant(s.family), statement: s }));
  });
  const accounts = new Map<string, Set<string>>();
  for (const k of new Set([...parent.keys(), ...[...parent.keys()].map(find)])) accounts.set(find(k), new Set([...(accounts.get(find(k)) ?? []), k]));
  const rowById = new Map(rows.map((r) => [r.id as string, r]));

  // A charge an earlier statement already settled can't also be on one of these:
  // without this, --since would let last month's coffee hide this month's identical one.
  const firstDay = new Map<string, string>();
  for (const l of lines) if (l.date < (firstDay.get(accountOf(l.cardLast4)) ?? "9999")) firstDay.set(accountOf(l.cardLast4), l.date);
  const open = txns.filter((t) => {
    const settledOn = rowById.get(t.id)!.statement_txn_on as string | null;
    return !settledOn || settledOn >= (firstDay.get(accountOf(t.card_last4)) ?? "");
  });

  const strict = matchLines(lines, open, accountOf);
  const second = secondPass(strict.unmatchedLines, strict.unmatchedTxns, (id) => (rowById.get(id)?.merchant as string | null) ?? null, accountOf);
  const matches = [...strict.matches, ...second.latePosted];
  const missing = second.unmatchedLines as typeof lines;

  // cardIQ rows inside a statement's dates that the statement doesn't contain.
  // The last few days of a period are left out: a charge made then often posts on
  // the next statement.
  const windows = used.map((s) => {
    const ds = s.lines.map((l) => l.date).sort();
    const to = ds.length ? new Date(Date.parse(`${ds[ds.length - 1]}T00:00:00Z`) - 3 * 86400000).toISOString().slice(0, 10) : undefined;
    return { cards: new Set<string | undefined>(s.cardLast4s.length ? s.cardLast4s : [cardOf(s)]), from: ds[0] as string | undefined, to: to ?? "" };
  });
  const notOnStatement = second.unmatchedTxns.filter((t) =>
    windows.some((w) => w.from && w.cards.has(t.card_last4) && t.day >= w.from && t.day <= w.to),
  );
  // A second cardIQ row with the same card, day and amount as one the statement
  // confirmed is most likely the same alert stored twice.
  const confirmed = new Set(matches.map((m) => `${m.txn.card_last4}|${m.txn.day}|${m.txn.txn_type}|${m.txn.amount_inr}`));
  const likelyDuplicates = notOnStatement.filter((t) => confirmed.has(`${t.card_last4}|${t.day}|${t.txn_type}|${t.amount_inr}`));
  const neverCharged = notOnStatement.filter((t) => !likelyDuplicates.includes(t));

  // One record per recent statement: that it was read, and what on it KP should see.
  const checks: StatementCheck[] = statements.filter((s) => istDay(s.date) >= CHECKED_SINCE && s.family !== "forwarded" && s.gmail_id).map((s) => {
    const printed = s.cardLast4s.length ? s.cardLast4s : [cardOf(s)].filter((c): c is string => Boolean(c));
    const mine = new Set(printed.map(accountOf));
    const win = windows[used.indexOf(s)];
    const received = istDay(s.date);
    const monthBefore = istDay(new Date(Date.parse(s.date) - 30 * 86400000).toISOString());
    // A row this statement itself added on an earlier run is still a charge no email mentioned.
    const ownRows = matches.filter((m) => String(rowById.get(m.txn.id)?.gmail_message_id).startsWith(`stmt:${s.gmail_id}:`)).map((m) => m.line);
    const addedNow = missing.filter((l) => l.statement === s);
    return checkRecord({
      gmail_id: s.gmail_id, family: s.family, received_on: received, cards: printed, lines: s.lines, tie: s.tie,
      noCard: s.lines.filter((l) => ADDABLE.has(l.kind) && !cardOf(s, l)).length,
      unknownCards: [...new Set(s.lines.flatMap((l) => (l.cardLast4 && !known(l.cardLast4) ? [l.cardLast4] : [])))],
      withoutAlert: [...addedNow, ...ownRows].filter((l) => l.direction === "debit").map((l) => ({ key: l.key, merchant: statementMerchant(l.merchant), amount: l.amount, date: l.date })),
      refundsMissing: !win?.from ? [] : neverCharged.filter((t) => t.txn_type === "credit" && win.cards.has(t.card_last4) && t.day >= win.from! && t.day <= win.to)
        .map((t) => ({ id: t.id, merchant: rowById.get(t.id)?.merchant as string | null, amount: t.amount_inr, day: t.day })),
      knownCharges: txns.filter((t) => t.txn_type === "debit" && mine.has(accountOf(t.card_last4)) && t.day > monthBefore && t.day < received).length,
      added: addedNow.length + fees.filter((f) => f.statement === s && !heldFees.has(f.key)).length,
    }, now);
  });

  return {
    used, unreconciled, duplicates, cards, rows, rowById, txns, accounts, accountOf, lines, noCard, unknownCards, otherKinds,
    fees, heldFees, matches, second, missing, likelyDuplicates, neverCharged, checks,
  };
}

/** Adds the charges, refunds and monthly fee rows cardIQ lacks. Safe to repeat: each line has one fixed id. */
export async function addMissing(sb: SupabaseClient, uid: string, c: Comparison): Promise<number> {
  const mappingsRes = await sb.from("merchant_mappings").select("raw_name, normalized_name, category, subcategory").eq("user_id", uid);
  if (mappingsRes.error) throw new Error(mappingsRes.error.message);
  const cardByLast4 = new Map(c.cards.map((card) => [card.last4, card.id]));
  const merchantMap = new Map((mappingsRes.data ?? []).map((m) => [String(m.raw_name).toLowerCase(), m as { normalized_name?: string; category?: string | null; subcategory?: string | null }]));
  const categoryAliases = await loadCategoryAliases(sb, uid);

  const alerts = c.rows.filter((r) => !String(r.gmail_message_id).startsWith("stmt:")).map((r) => ({
    merchant: r.merchant as string | null, day: istDay(r.txn_at as string), category: r.category as string | null, subcategory: r.subcategory as string | null,
  }));
  const payload = c.missing.map((l) => {
    const rawKey = l.merchant.toLowerCase();
    const cleaned = cleanMerchant(statementMerchant(l.merchant));
    const familiar = familiarMerchant(l.merchant, l.date, alerts);
    const mapping = merchantMap.get(rawKey) ?? (cleaned ? merchantMap.get(cleaned.toLowerCase()) : undefined);
    const merchant = mapping?.normalized_name ?? familiar?.merchant ?? cleaned ?? l.merchant;
    const resolved = !mapping && familiar?.category ? { category: familiar.category, subcategory: familiar.subcategory } : resolveTxnCategory(mapping, categorizeFull(merchant), categoryAliases);
    return {
      user_id: uid,
      card_id: cardByLast4.get(l.cardLast4) ?? null,
      card_last4: l.cardLast4,
      amount_inr: l.amount,
      original_currency: l.foreign?.currency ?? "INR",
      original_amount: l.foreign?.amount ?? l.amount,
      low_confidence: false,
      merchant,
      category: resolved.category,
      subcategory: resolved.subcategory,
      txn_type: l.direction,
      // Statements give a day, not a time: noon IST keeps it on the right day in every view.
      txn_at: new Date(`${l.date}T12:00:00+05:30`).toISOString(),
      gmail_message_id: l.key,
      raw_subject: `Card statement: ${l.statement.subject}`,
      raw_body: `${l.date} | ${l.description} | ${l.amount.toFixed(2)} ${l.direction === "credit" ? "Cr" : "Dr"}${l.foreign ? ` | ${l.foreign.currency} ${l.foreign.amount}` : ""} — line from the card statement emailed ${l.statement.date.slice(0, 10)}`,
    };
  });
  for (const f of c.fees) {
    const resolved = resolveTxnCategory(merchantMap.get(f.merchant.toLowerCase()), categorizeFull(f.merchant), categoryAliases);
    payload.push({
      user_id: uid, card_id: cardByLast4.get(f.cardLast4) ?? null, card_last4: f.cardLast4,
      amount_inr: f.amount, original_currency: "INR", original_amount: f.amount, low_confidence: false,
      merchant: f.merchant, category: resolved.category, subcategory: resolved.subcategory, txn_type: f.direction,
      txn_at: new Date(`${f.day}T12:00:00+05:30`).toISOString(),
      gmail_message_id: f.key,
      raw_subject: `Card statement: ${f.statement.subject}`,
      raw_body: [`${f.items.length} bank charges from the card statement emailed ${f.statement.date.slice(0, 10)}`,
        ...f.items.map((l) => `${l.date} | ${l.description} | ${l.amount.toFixed(2)} ${l.direction === "credit" ? "Cr" : "Dr"}`)].join("\n"),
    });
  }

  let added = 0;
  for (let i = 0; i < payload.length; i += 200) {
    // Only rows that weren't there come back, so this counts what was really added.
    const { data, error } = await sb.from("transactions").upsert(payload.slice(i, i + 200), { onConflict: "user_id,gmail_message_id", ignoreDuplicates: true }).select("id");
    if (error) throw new Error(`Write failed after ${added} new rows: ${error.message}`);
    added += data?.length ?? 0;
  }
  return added;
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
    return how !== "foreign_inr_approx" && !String(row.gmail_message_id).startsWith("stmt:") &&
      row.statement_amount_inr == null && row.statement_txn_on == null &&
      (how === "foreign" || txn.day === line.date ||
        merchantsAgree(row.merchant as string | null, line.description));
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
