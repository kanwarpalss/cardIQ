// The record of which card statements have been checked, and what each one showed
// that a person should look at. Without it, a statement with nothing missing looks
// the same as one nobody ever opened.
//
// Kept as one private JSON file per owner in the existing private bucket. Holds
// totals and findings, never a password, a PDF or a full card number.

import type { SupabaseClient } from "@supabase/supabase-js";
import { REWARDS_BUCKET } from "../rewards/storage";
import { bankName, familyOf, statementLabel } from "./families";
import type { StatementLine, TieOut } from "./parse";

export type ConcernKind = "late_fee" | "interest" | "annual_fee" | "cash_advance" | "over_limit" | "rupee_billing" | "fx_fee_high" | "no_alert" | "refund_not_billed" | "didnt_balance" | "unknown_card";
export type Concern = { key: string; kind: ConcernKind; /** Rupees in question, 0 when it isn't about one sum. */ amount: number; text: string };

export type StatementCheck = {
  gmail_id: string;
  family: string;
  /** Last fours printed on it. */
  cards: string[];
  /** Day the statement email arrived. */
  received_on: string;
  result: "balanced" | "no_activity" | "didnt_balance";
  total_due: number | null;
  lines: number;
  /** Rows this check added to cardIQ. */
  added: number;
  concerns: Concern[];
  checked_at: string;
};
export type StatementChecks = { version: 1; user_id: string; checks: Record<string, StatementCheck> };

const pathFor = (uid: string) => {
  if (!/^[a-f0-9-]{36}$/i.test(uid)) throw new Error("Invalid statement-check owner");
  return `${uid}/statement-checks.json`;
};

export function decodeChecks(raw: string, uid: string): StatementChecks {
  const s = JSON.parse(raw) as StatementChecks;
  if (!s || s.version !== 1 || s.user_id !== uid || !s.checks || typeof s.checks !== "object" || Array.isArray(s.checks) ||
      Object.entries(s.checks).some(([id, c]) => !c || c.gmail_id !== id || !Array.isArray(c.cards) || !Array.isArray(c.concerns) || !/^\d{4}-\d{2}-\d{2}$/.test(c.received_on))) {
    throw new Error("The record of checked statements is damaged or belongs to another account");
  }
  return s;
}

export async function loadStatementChecks(sb: SupabaseClient, uid: string): Promise<StatementChecks> {
  const { data, error } = await sb.storage.from(REWARDS_BUCKET).download(pathFor(uid));
  if (!error) return decodeChecks(await data.text(), uid);
  // Only "there is no file yet" may read as empty. Anything else would list checked statements as unchecked.
  const listed = await sb.storage.from(REWARDS_BUCKET).list(uid, { search: "statement-checks.json" });
  if (listed.error) throw new Error(`Record of checked statements: ${listed.error.message}`);
  if (listed.data.some((f) => f.name === "statement-checks.json")) throw new Error(`Record of checked statements: ${error.message || "couldn't be read"}`);
  return { version: 1, user_id: uid, checks: {} };
}

export async function saveStatementChecks(sb: SupabaseClient, uid: string, found: StatementCheck[]): Promise<void> {
  const state = await loadStatementChecks(sb, uid);
  for (const c of found) {
    const before = state.checks[c.gmail_id];
    // A later run finds nothing left to add, so its zero must not replace the first run's count.
    state.checks[c.gmail_id] = before ? { ...c, added: before.added + c.added } : c;
  }
  const { error } = await sb.storage.from(REWARDS_BUCKET).upload(pathFor(uid), JSON.stringify(state), { contentType: "application/json", upsert: true, cacheControl: "0" });
  if (error) throw new Error(`Record of checked statements: ${error.message}`);
}

const inr = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** A bank's foreign-currency fee is 2% to 3.5%. Above this, something else is being charged. */
const FX_FEE_LIMIT = 0.036;

const WATCHED: [ConcernKind, RegExp, (amount: string, on: string, card: string) => string][] = [
  ["late_fee", /\blate\b.*\b(?:fee|charge|payment)|\b(?:fee|charge)s?\b.*\blate\b/i, (a, d, c) => `${c} charged a late-payment fee of ${a} on ${d}. If the bill was paid on time, ask the bank to reverse it.`],
  ["interest", /\binterest\b|finance charge|\bfin(?:ance)? chg/i, (a, d, c) => `${c} charged ${a} interest on ${d}. Interest only applies when a bill isn't paid in full by its due date.`],
  ["annual_fee", /\b(?:annual|renewal|joining|membership)\b.*\bfee\b|\bfee\b.*\b(?:annual|renewal|joining|membership)\b/i, (a, d, c) => `${c} charged its yearly fee, ${a}, on ${d}. Check whether your spend should have waived it.`],
  ["cash_advance", /\bcash (?:advance|withdrawal)/i, (a, d, c) => `${c} charged ${a} for a cash withdrawal on ${d}.`],
  ["over_limit", /over[- ]?limit/i, (a, d, c) => `${c} charged ${a} for going over the limit on ${d}.`],
  ["rupee_billing", /\bdcc\b|dynamic currency/i, (a, d, c) => `${c} charged ${a} because a foreign seller billed you in rupees (around ${d}). Paying in the seller's own currency avoids this fee.`],
];

/** What the bank itself printed that a person should see. Fees already reversed on the same statement are left out. */
export function statementConcerns(gmailId: string, lines: StatementLine[], card: string): Concern[] {
  const out: Concern[] = [];
  // Only a credit that says it is giving a fee back. A refund or payment of the same size is a coincidence.
  const givesBack = (l: StatementLine) => l.kind === "fee_reversal" || (l.kind !== "payment" && /revers|waive|\bfees?\b|\binterest\b|finance charge/i.test(l.description));
  const reversed = lines.filter((l) => l.direction === "credit" && givesBack(l)).map((l) => ({ amount: l.amount, used: false }));
  const undone = (amount: number) => {
    const hit = reversed.find((r) => !r.used && Math.abs(r.amount - amount) <= 0.005);
    if (hit) hit.used = true;
    return Boolean(hit);
  };
  const perKind = new Map<ConcernKind, { total: number; on: string }>();
  for (const l of lines) {
    if (l.direction !== "debit" || (l.kind !== "fee" && !/\bcash (?:advance|withdrawal)/i.test(l.description))) continue;
    const kind = WATCHED.find(([, re]) => re.test(l.description))?.[0];
    if (!kind || undone(l.amount)) continue;
    const sum = perKind.get(kind);
    perKind.set(kind, { total: Math.round(((sum?.total ?? 0) + l.amount) * 100) / 100, on: l.date });
  }
  for (const [kind, , say] of WATCHED) {
    const sum = perKind.get(kind);
    if (sum) out.push({ key: `${gmailId}:${kind}`, kind, amount: sum.total, text: say(inr(sum.total), day(sum.on), card) });
  }
  const sumOf = (keep: (l: StatementLine) => boolean) => lines.filter((l) => l.direction === "debit" && keep(l)).reduce((s, l) => s + l.amount, 0);
  const abroad = sumOf((l) => l.kind === "purchase" && l.foreign !== null);
  const fxFee = sumOf((l) => l.kind === "fee" && /foreign|forex|cross.?currency|\bfcy\b/i.test(l.description) && !/gst/i.test(l.description));
  if (abroad > 0 && fxFee / abroad > FX_FEE_LIMIT) {
    out.push({ key: `${gmailId}:fx_fee_high`, kind: "fx_fee_high", amount: Math.round(fxFee * 100) / 100, text: `${card} charged ${inr(fxFee)} in foreign-currency fees on ${inr(abroad)} spent abroad, ${((fxFee / abroad) * 100).toFixed(1)}%. Cards charge 3.5% at most, so ask the bank to explain it.` });
  }
  return out;
}

/** Banks that never email about a charge, so a line without an alert means nothing. */
const NO_ALERTS = new Set(["au"]);

export type CheckedStatement = {
  gmail_id: string;
  family: string;
  received_on: string;
  cards: string[];
  lines: StatementLine[];
  tie: TieOut;
  /** Charges the statement puts on no card, so they weren't compared. */
  noCard?: number;
  /** Printed cards cardIQ doesn't know, so their lines weren't compared. */
  unknownCards: string[];
  /** Purchases billed here that no alert email ever mentioned. */
  withoutAlert: { key: string; merchant: string; amount: number; date: string }[];
  /** Refunds emailed about inside this statement's dates that it doesn't show. */
  refundsMissing: { id: string; merchant: string | null; amount: number; day: string }[];
  /** Charges cardIQ holds on this card for the period. Only used when no line could be read. */
  knownCharges: number;
  added: number;
};

/** One statement's record: that it was read, and what on it a person should see. */
export function checkRecord(s: CheckedStatement, now: Date): StatementCheck {
  const label = [bankName(s.family), s.cards.map((c) => `••${c}`).join("/")].filter(Boolean).join(" ");
  // Nothing read from a card that was in use means the bank changed its layout, not a quiet month.
  const unread = s.tie.how === "empty" && s.knownCharges > 0;
  const concerns: Concern[] = [];
  const add = (kind: ConcernKind, key: string, amount: number, text: string) => concerns.push({ key: `${key}:${kind}`, kind, amount, text });
  if (unread) {
    add("didnt_balance", s.gmail_id, 0, `cardIQ couldn't read any charges on the ${label} statement of ${day(s.received_on)}, though it knows of ${s.knownCharges} in that month. The bank has probably changed its layout.`);
  } else if (!s.tie.ok) {
    add("didnt_balance", s.gmail_id, 0, `The ${label} statement of ${day(s.received_on)} doesn't add up to its own printed total as cardIQ reads it, so nothing from it was used.`);
  } else {
    concerns.push(...statementConcerns(s.gmail_id, s.lines, label));
    if (s.noCard) add("unknown_card", s.gmail_id, 0, `The ${label} statement of ${day(s.received_on)} doesn't say which card ${s.noCard === 1 ? "one charge is" : `${s.noCard} charges are`} on, so ${s.noCard === 1 ? "it wasn't" : "they weren't"} compared.`);
    for (const c of s.unknownCards) add("unknown_card", `${s.gmail_id}:${c}`, 0, `The ${label} statement has charges on card ••${c}, which cardIQ doesn't know, so they weren't compared.`);
    if (!NO_ALERTS.has(s.family)) for (const l of s.withoutAlert) {
      add("no_alert", l.key, l.amount, `${label} billed ${inr(l.amount)} at ${l.merchant} on ${day(l.date)}, and the bank never emailed about it. Do you recognise it?`);
    }
    for (const r of s.refundsMissing) {
      add("refund_not_billed", r.id, r.amount, `${label}: a refund of ${inr(r.amount)} from ${r.merchant ?? "an unnamed shop"} was emailed on ${day(r.day)}, but the statement covering that day doesn't show it.`);
    }
  }
  return {
    gmail_id: s.gmail_id, family: s.family, cards: s.cards, received_on: s.received_on,
    result: unread || !s.tie.ok ? "didnt_balance" : s.tie.how === "empty" ? "no_activity" : "balanced",
    total_due: s.tie.totalDue, lines: s.lines.length, added: s.added, concerns, checked_at: now.toISOString(),
  };
}

/** Ids of every ledger row that came from a statement. */
export async function statementRowIds(sb: SupabaseClient, uid: string): Promise<string[]> {
  const PAGE = 1000;
  const ids: string[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await sb.from("transactions").select("gmail_message_id")
      .eq("user_id", uid).like("gmail_message_id", "stmt:%").order("gmail_message_id").range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    ids.push(...(data ?? []).map((r) => r.gmail_message_id as string));
    if (!data || data.length < PAGE) return ids;
  }
}

export type WaitingStatement = { id: string; family: string; label: string; received_on: string };
type InboxMail = { id?: string; from: string; subject: string; sentAt: string | null; files: string[] };

/** The first month whose statements are all expected to be checked (fees count as spend from here too). */
export const CHECKED_SINCE = "2026-11-01";
const istDay = (t: number) => new Date(t + 5.5 * 3600e3).toISOString().slice(0, 10);

/** Monthly card statements in the mailbox that nobody has checked yet, oldest first. */
export function waitingStatements(mails: InboxMail[], checks: StatementChecks, statementRowIds: Iterable<string>): WaitingStatement[] {
  // Rows saved before this record existed also prove their statement was read. One that
  // didn't balance isn't waiting for anyone: unlocking it again wouldn't help, and its concern says so.
  const done = new Set([...Object.keys(checks.checks), ...[...statementRowIds].map((id) => id.split(":")[1])]);
  return mails.flatMap((m) => {
    const t = m.sentAt ? Date.parse(m.sentAt) : NaN;
    const email = { from: m.from, subject: m.subject, attachments: m.files };
    const family = familyOf(email);
    if (!m.id || !Number.isFinite(t) || istDay(t) < CHECKED_SINCE || done.has(m.id) || !family) return [];
    return [{ id: m.id, family, label: statementLabel(email), received_on: istDay(t) }];
  }).sort((a, b) => a.received_on.localeCompare(b.received_on));
}
