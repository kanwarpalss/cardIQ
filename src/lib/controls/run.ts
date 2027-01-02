// The daily controls check: gathers what KP was charged, billed, promised and
// redeemed, runs the rules over it, and builds the report AI HQ's "needs your yes"
// list reads. It changes nothing in the ledger and sends nothing to anyone.
//
// Each source is read separately. One that fails marks the whole run as not ok,
// because silence from a check that didn't look is worse than no check at all.

import type { SupabaseClient } from "@supabase/supabase-js";
import { billedPaise } from "../billed-amount";
import { getCardSpec } from "../cards/registry";
import { mailboxOf } from "../gmail/mailbox";
import type { ImapSource } from "../gmail/mail-source";
import { stripHtml } from "../gmail/strip";
import { fetchAllPaginated } from "../paginate";
import { cardShort } from "../points/labels";
import { reissuedCards } from "../private-details";
import { istDay } from "../rewards/dates";
import { cachedRewardMail } from "../rewards/mail-cache";
import { REWARDS_BUCKET } from "../rewards/storage";
import { loadStatementChecks, statementRowIds, waitingStatements, type StatementChecks } from "../statements/checks";
import { bankName, familyOf } from "../statements/families";
import { cardStatementMails } from "../statements/statement-mail";
import { controlQuery, mergePayments, readControlMail, refundToCards, type Bill, type Conversion, type Payment, type Redemption } from "./mail";
import {
  billedHigher, billFindings, doubleCharges, missingRefunds, pointsFindings, shortlist, tinyRepeats, untrackedCards,
  type ControlRefund, type ControlTxn, type Finding, type PointsReading,
} from "./rules";

const DAY = 86400000;
/** Long enough to cover the newest statement plus the month before it. */
export const LOOKBACK_DAYS = 75;
/** A day's mail is a handful. More than this on one run means the search went wrong. */
const MOST_MAILS = 400;

export type ControlsResult = { uid: string; findings: Finding[]; failed: string[]; looked: { charges: number; mails: number; bills: number; statements: number; /** Statements nobody has unlocked yet, or null if that couldn't be told. */ waiting: number | null } };
type Card = { last4: string; product_key: string; nickname: string | null };

const FAMILY_OF_ISSUER: [RegExp, string][] = [[/hdfc/i, "hdfc"], [/axis/i, "axis"], [/icici/i, "icici"], [/hsbc/i, "hsbc"], [/indusind/i, "indusind"], [/^AU /i, "au"]];
const familyOfCard = (productKey: string) => FAMILY_OF_ISSUER.find(([re]) => re.test(getCardSpec(productKey)?.issuer ?? ""))?.[1] ?? null;

/** A bank whose cards are in use but whose statements stopped arriving can't be checked at all. */
export function missingStatements(cards: Card[], statements: { family: string; on: string }[], txns: ControlTxn[], today: string, name: (card: string) => string): Finding[] {
  const before = (days: number) => istDay(new Date(Date.parse(`${today}T00:00:00Z`) - days * DAY));
  const byBank = new Map<string, string[]>();
  for (const c of cards) {
    const family = familyOfCard(c.product_key);
    // Charged at least 40 days ago, so a statement listing it has certainly been made since.
    if (family && txns.some((t) => t.card === c.last4 && t.type === "debit" && t.day < before(40))) byBank.set(family, [...(byBank.get(family) ?? []), c.last4]);
  }
  return [...byBank].flatMap(([family, last4s]) => {
    if (statements.some((s) => s.family === family && s.on >= before(40))) return [];
    return [{ key: `no-statement:${family}`, rule: "no_statement", rank: 2 as const, amount: 0,
      text: `${bankName(family)} hasn't emailed a statement for over 40 days, so ${last4s.map(name).join(" and ")} can't be checked. Turn e-statements back on in the ${bankName(family)} app, or download them there.` }];
  });
}

export async function runControls(sb: SupabaseClient, now: Date): Promise<ControlsResult> {
  const today = istDay(now);
  const since = new Date(now.getTime() - LOOKBACK_DAYS * DAY).toISOString();
  const { data: settings, error } = await sb.from("user_settings").select("user_id").not("gmail_app_password_encrypted", "is", null).limit(1).single();
  if (error || !settings) throw new Error(`user settings: ${error?.message ?? "no mailbox connected"}`);
  const uid = settings.user_id as string;
  const failed: string[] = [];
  const findings: Finding[] = [];
  const part = async <T>(label: string, job: () => Promise<T>, otherwise: T): Promise<T> => {
    try {
      return await job();
    } catch (e) {
      failed.push(`${label}: ${e instanceof Error ? e.message : String(e)}`);
      return otherwise;
    }
  };

  const { data: cardRows, error: cardsErr } = await sb.from("cards").select("last4, product_key, nickname").eq("user_id", uid);
  if (cardsErr) throw new Error(`cards: ${cardsErr.message}`);
  const cards = (cardRows ?? []) as Card[];
  // With no cards nothing can ever match, which would read as "all clear".
  if (!cards.length) throw new Error("cards: none on file, so nothing could be checked");
  const saved = new Map(cards.map((c) => [c.last4, c]));
  // A replaced card keeps its account: fold its numbers onto the one saved in cardIQ.
  const accountOf = (last4: string) => (saved.has(last4) ? last4 : reissuedCards().find((chain) => chain.includes(last4))?.find((n) => saved.has(n)) ?? last4);
  const name = (last4: string) => {
    const card = saved.get(accountOf(last4));
    return card ? `${card.nickname?.trim() || cardShort(card.product_key)} ••${card.last4}` : `card ••${last4}`;
  };

  // ── What was charged and promised ─────────────────────────────────────────
  const txns = await part("charges", async () => {
    type Row = Record<"id" | "card_last4" | "txn_at" | "txn_type" | "merchant" | "original_currency" | "gmail_message_id", string> & { amount_inr: unknown; original_amount: unknown; statement_amount_inr: unknown; statement_txn_on: unknown };
    const [page, orders] = await Promise.all([
      fetchAllPaginated<Row>(async (from, size) => sb.from("transactions")
        .select("id, card_last4, txn_at, txn_type, merchant, amount_inr, original_currency, original_amount, gmail_message_id, statement_amount_inr, statement_txn_on", from === 0 ? { count: "exact" } : undefined)
        .eq("user_id", uid).gte("txn_at", since).order("txn_at").order("id").range(from, from + size - 1) as never),
      fetchAllPaginated<{ txn_id: string }>(async (from, size) => sb.from("orders").select("txn_id", from === 0 ? { count: "exact" } : undefined)
        .eq("user_id", uid).eq("kind", "order").eq("review_status", "confirmed").not("txn_id", "is", null).gte("order_at", since).order("id").range(from, from + size - 1) as never),
    ]);
    if (page.error || orders.error) throw new Error((page.error ?? orders.error)!.message);
    const receipts = new Map<string, number>();
    for (const o of orders.rows) receipts.set(o.txn_id, (receipts.get(o.txn_id) ?? 0) + 1);
    return page.rows.filter((r) => !r.gmail_message_id.includes(":fees:")).map((r): ControlTxn => {
      const billed = billedPaise(r);
      return {
        id: r.id, card: accountOf(r.card_last4), at: r.txn_at, day: istDay(new Date(r.txn_at)), type: r.txn_type as "debit" | "credit",
        amount: billed === null ? Number(r.amount_inr) : billed / 100, alertAmount: Number(r.amount_inr), billed: billed !== null,
        currency: (r.original_currency ?? "INR").toUpperCase(), originalAmount: Number(r.original_amount ?? r.amount_inr), merchant: r.merchant ?? "An unnamed shop", orders: receipts.get(r.id) ?? 0,
      };
    });
  }, [] as ControlTxn[]);
  // An empty quarter isn't a quiet one: it means the ledger wasn't read.
  if (!txns.length && !failed.length) failed.push("charges: none found in the last 75 days");

  const refunds = await part("refund emails", async () => {
    const { data, error: e } = await sb.from("orders").select("id, merchant_name, source, total_amount, order_at, txn_id, duplicate_of, gmail_message_id")
      .eq("user_id", uid).eq("kind", "refund").gte("order_at", since).limit(1000);
    if (e) throw new Error(e.message);
    const real = (data ?? []).filter((r) => !r.duplicate_of && r.total_amount != null);
    const shopOf = (r: (typeof real)[number]) => { const s: string = r.merchant_name ?? r.source; return s.charAt(0).toUpperCase() + s.slice(1); };
    const matched = real.filter((r) => r.txn_id).map((r): ControlRefund =>
      ({ id: r.id, merchant: shopOf(r), amount: Number(r.total_amount), on: istDay(new Date(r.order_at)), creditId: r.txn_id, card: null }));
    const open = real.filter((r) => !r.txn_id);
    const bodies = new Map<string, string>();
    for (let i = 0; i < open.length; i += 50) {
      const seen = await sb.from("gmail_seen_messages").select("gmail_message_id, raw_body").eq("user_id", uid).in("gmail_message_id", open.slice(i, i + 50).map((r) => r.gmail_message_id));
      if (seen.error) throw new Error(seen.error.message);
      for (const m of seen.data ?? []) bodies.set(m.gmail_message_id, m.raw_body ?? "");
    }
    return matched.concat(open.flatMap((r) => refundToCards(bodies.get(r.gmail_message_id) ?? "", Number(r.total_amount)).flatMap((to, i): ControlRefund[] => {
      // A card cardIQ doesn't track can't show its refund here; that card has its own finding.
      if (to.last4 && !saved.has(accountOf(to.last4))) return [];
      return [{ id: i ? `${r.id}:${i}` : r.id, merchant: shopOf(r), amount: to.amount, on: istDay(new Date(r.order_at)), creditId: null, card: to.last4 ? accountOf(to.last4) : null }];
    })));
  }, [] as ControlRefund[]);

  const readings = await part("points balances", async () => {
    const { data, error: e } = await sb.from("reward_balances").select("balance, as_of, cards(last4, product_key)").eq("user_id", uid).gte("as_of", since.slice(0, 10)).order("as_of").order("created_at").limit(1000);
    if (e) throw new Error(e.message);
    return (data ?? []).flatMap((r): PointsReading[] => {
      const card = r.cards as unknown as { last4: string; product_key: string } | null;
      return card ? [{ card: card.last4, bank: familyOfCard(card.product_key), balance: Number(r.balance), on: String(r.as_of).slice(0, 10) }] : [];
    });
  }, [] as PointsReading[]);

  // ── What the mailbox says ─────────────────────────────────────────────────
  const box = await part("mailbox", async () => {
    const found = await mailboxOf(sb, uid);
    if (!found) throw new Error("Gmail isn't connected");
    return found;
  }, null);
  const facts = { bills: [] as Bill[], payments: [] as Payment[], redemptions: [] as Redemption[], conversions: [] as Conversion[] };
  let mails = 0;
  if (box) {
    await part("bill and points emails", async () => {
      const unread = await readFacts(box.open, uid, facts, (n) => { mails = n; });
      if (unread.length) throw new Error(`${unread.length} couldn't be read, the newest “${unread[0]}”. The sender has probably changed its layout.`);
    }, undefined);
  }
  const statementMails = box ? await part("statement emails", () => cardStatementMails(box.user, box.pass), null) : null;
  const statements = statementMails?.flatMap((m) => {
    const family = familyOf({ from: m.from, subject: m.subject, attachments: m.files });
    return family && m.sentAt ? [{ family, on: istDay(new Date(m.sentAt)) }] : [];
  }) ?? null;
  const checks = await part("checked statements", () => loadStatementChecks(sb, uid), null);
  const waiting = statementMails && checks ? await part("unchecked statements", async () => waitingStatements(statementMails, checks, await statementRowIds(sb, uid)).length, null) : null;

  // ── The rules ─────────────────────────────────────────────────────────────
  const merged = mergePayments(facts.payments);
  const known = (last4: string) => saved.has(accountOf(last4));
  findings.push(
    ...billFindings(facts.bills, merged, today, accountOf, (c) => name(c)),
    ...untrackedCards(facts.bills, known),
    ...pointsFindings(facts.redemptions, facts.conversions, readings, now, name),
    ...doubleCharges(txns, name), ...tinyRepeats(txns, name), ...billedHigher(txns, name), ...missingRefunds(refunds, txns, today, name),
    ...(statements ? missingStatements(cards, statements, txns, today, name) : []),
  );
  const fromStatements = statementFindings(checks, now);
  findings.push(...fromStatements.findings);
  return { uid, findings, failed, looked: { charges: txns.length, mails, bills: facts.bills.length, statements: fromStatements.read, waiting } };
}

/** What the checked statements themselves showed. The Statements screen asks again, so one just unlocked counts at once. */
export function statementFindings(checks: StatementChecks | null, now: Date): { read: number; findings: Finding[] } {
  const recent = istDay(new Date(now.getTime() - LOOKBACK_DAYS * DAY));
  const seen = Object.values(checks?.checks ?? {}).filter((c) => c.received_on >= recent);
  return { read: seen.length, findings: seen.flatMap((s) => s.concerns.map((c): Finding => (
    { key: `${FROM_STATEMENT}${c.key}`, rule: c.kind, rank: c.kind === "no_alert" || c.kind === "late_fee" || c.kind === "interest" ? 1 : 2, amount: c.amount, text: c.text }))) };
}
export const FROM_STATEMENT = "statement:";

/** Fills `facts` and returns the subjects of mails that should have been readable but weren't, newest first. */
async function readFacts(open: () => ImapSource, uid: string, facts: { bills: Bill[]; payments: Payment[]; redemptions: Redemption[]; conversions: Conversion[] }, count: (n: number) => void): Promise<string[]> {
  const sources = [open(), open(), open()];
  try {
    const unread: { at: string; subject: string }[] = [];
    await Promise.all(sources.map(async (source, i) => {
      // A connection can only read what it found itself, so each one searches and takes a share.
      const heads = (await source.searchHeaders(controlQuery(LOOKBACK_DAYS))).sort((a, b) => a.id.localeCompare(b.id));
      if (heads.length > MOST_MAILS) throw new Error(`${heads.length} emails matched, far more than expected`);
      if (i === 0) count(heads.length);
      for (const [n, h] of heads.entries()) {
        if (n % sources.length !== i) continue;
        const receivedAt = h.receivedAt ?? h.date;
        if (!receivedAt) continue;
        // The subject alone rules most mail out, without downloading it.
        if (readControlMail({ ...h, receivedAt, body: "" }) === null) continue;
        const m = await cachedRewardMail(uid, h.id, () => source.fetchMessage(h.id));
        const fact = readControlMail({ id: h.id, from: h.from, subject: h.subject, receivedAt, body: m.textBody || stripHtml(m.htmlBody) });
        if (fact === "unread") unread.push({ at: receivedAt, subject: h.subject });
        else if (fact?.kind === "bill") facts.bills.push(fact);
        else if (fact?.kind === "payment") facts.payments.push(fact);
        else if (fact?.kind === "redemption") facts.redemptions.push(fact);
        else if (fact?.kind === "conversion") facts.conversions.push(fact);
      }
    }));
    return unread.sort((a, b) => b.at.localeCompare(a.at)).map((u) => u.subject);
  } finally {
    for (const s of sources) void s.close().catch((e) => console.warn("[controls] close:", e instanceof Error ? e.message : e));
  }
}

// ─── The report ──────────────────────────────────────────────────────────────

export type ControlsReport = { check: "cardiq-controls"; ran_at: string; ok: boolean; summary: string; items: { key: string; text: string }[]; last_good: string | null };

export function controlsReport(r: ControlsResult, prevLastGood: string | null, now: Date): ControlsReport {
  const ok = r.failed.length === 0;
  const ran_at = now.toISOString();
  const { charges, bills, statements } = r.looked;
  const items = shortlist(r.findings);
  return {
    check: "cardiq-controls", ran_at, ok,
    summary: ok ? `Checked ${charges} charges, ${bills} bills and ${statements} statements from the last ${LOOKBACK_DAYS} days: ${items.length ? `${items.length} to look at` : "nothing to raise"}.` : `Only partly ran. ${r.failed.join("; ")}`,
    items, last_good: ok ? ran_at : prevLastGood,
  };
}

export const controlsFailure = (message: string, prevLastGood: string | null, now: Date): ControlsReport =>
  ({ check: "cardiq-controls", ran_at: now.toISOString(), ok: false, summary: `Did not run: ${message}`, items: [], last_good: prevLastGood });

export type SavedControls = Omit<ControlsReport, "items"> & { findings: Finding[]; waiting?: number | null };

/** The last daily check, or null before its first run. */
export async function loadControls(sb: SupabaseClient, uid: string): Promise<SavedControls | null> {
  if (!/^[a-f0-9-]{36}$/i.test(uid)) throw new Error("Invalid controls owner");
  const { data, error } = await sb.storage.from(REWARDS_BUCKET).download(`${uid}/controls.json`);
  if (error) {
    // Only "there is no file yet" may read as nothing found.
    const listed = await sb.storage.from(REWARDS_BUCKET).list(uid, { search: "controls.json" });
    if (listed.error || listed.data.some((f) => f.name === "controls.json")) throw new Error(`Controls report: ${listed.error?.message ?? error.message}`);
    return null;
  }
  const saved = JSON.parse(await data.text()) as SavedControls & { version: number; user_id: string };
  if (saved?.version !== 1 || saved.user_id !== uid || !Array.isArray(saved.findings) || !Number.isFinite(Date.parse(saved.ran_at))) throw new Error("The controls report is damaged or belongs to another account");
  return saved;
}

/** Every finding, kept privately next to the other shared state for the Statements screen and the controller agent to read. */
export async function saveControls(sb: SupabaseClient, r: ControlsResult, report: ControlsReport): Promise<void> {
  const { uid } = r;
  if (!/^[a-f0-9-]{36}$/i.test(uid)) throw new Error("Invalid controls owner");
  const { error } = await sb.storage.from(REWARDS_BUCKET).upload(`${uid}/controls.json`, JSON.stringify({ version: 1, user_id: uid, ...report, findings: r.findings, waiting: r.looked.waiting }),
    { contentType: "application/json", upsert: true, cacheControl: "0" });
  if (error) throw new Error(`Controls report: ${error.message}`);
}
