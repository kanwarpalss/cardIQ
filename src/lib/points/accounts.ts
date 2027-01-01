// My points: how accounts are grouped, where each balance comes from, what
// needs him, and what a typed edit saves. Pure; the screen does the saving.

import type { PickFigure } from "@/lib/balances/points-lines";
import { estimateNote, statementGives } from "@/lib/balances/statement-unlock";
import { daysUntil, fmtDate, fmtNum } from "@/lib/format";
import type { LoyaltyRow } from "@/lib/perks";
import type { ExpiringItem } from "@/lib/redemptions";
import { istDay, validDay } from "@/lib/rewards/dates";
import { REWARD_PROGRAM_SENDERS } from "@/lib/rewards/readers";
import { matchProgram } from "@/lib/transfer-partners/math";
import { balanceOf } from "@/lib/transfer-partners/partner-holdings";
import { PROGRAMS, type ProgramKey } from "@/lib/transfer-partners/programs";
import { listOf } from "./labels";
import { cardFullName, type Batch, type PointsCard } from "./wallet";

export type AccountKind = LoyaltyRow["program_type"];
export type Account = { row: LoyaltyRow; program: ProgramKey | null };

export const KIND_LABEL: Record<AccountKind, string> = { airline: "Airlines", hotel: "Hotels", other: "Other programmes" };

/** Saved accounts by kind. A known programme's own kind wins over what was
 *  picked when it was added, so Marriott never lands under Airlines. */
export function accountGroups(rows: LoyaltyRow[]): { kind: AccountKind; accounts: Account[] }[] {
  const all = rows.map((row): Account & { kind: AccountKind } => {
    const program = matchProgram(row.program_name);
    return { row, program, kind: program ? PROGRAMS[program].kind : row.program_type };
  });
  return (["airline", "hotel", "other"] as const)
    .map((kind) => ({ kind, accounts: all.filter((a) => a.kind === kind).map(({ row, program }) => ({ row, program })) }))
    .filter((g) => g.accounts.length);
}

const BY_EMAIL = new Set<string>(REWARD_PROGRAM_SENDERS.map((s) => s.key));

/** The mailbox is his, so a family member's account is always typed. */
export const accountSource = (program: ProgramKey | null, owner?: string | null) => (program && !owner && BY_EMAIL.has(program) ? "Email" : "You type it");
export function cardSource(card: Pick<PointsCard, "product_key" | "owner">): string {
  const gives = statementGives(card.product_key);
  if (!gives) return "You type it";
  // HSBC has emailed some months' statements and only a notice for others.
  if (gives === "pick") return "Emailed statement";
  if (gives === "earned") return "You + statements";
  return card.product_key.startsWith("axis_") && !card.owner ? "Email, statement" : "Monthly statement";
}

// ── Typed edits ─────────────────────────────────────────────────────────────

export type Typed<T> = { ok: true; value: T } | { ok: false; error: string };

/** "1,23,456" → 123456. Empty means "not saved", which is not zero. */
export function parseBalance(text: string): Typed<number | null> {
  const clean = text.replace(/[,\s]/g, "");
  if (!clean) return { ok: true, value: null };
  const n = Number(clean);
  if (!/^\d+$/.test(clean) || !Number.isSafeInteger(n)) return { ok: false, error: "Type the balance as a whole number." };
  return { ok: true, value: n };
}

export type AccountForm = {
  program_name: string; program_type: AccountKind; balance: string; points_expire_on: string;
  tier: string; tier_expires_on: string; member_id: string; linked_card: string; notes: string;
  /** A family member's name, or empty for his own. */
  owner: string;
};
export const EMPTY_ACCOUNT: AccountForm = {
  program_name: "", program_type: "airline", balance: "", points_expire_on: "", tier: "", tier_expires_on: "", member_id: "", linked_card: "", notes: "", owner: "",
};

export const formOf = (row: LoyaltyRow): AccountForm => {
  const balance = balanceOf(row);
  return {
    program_name: row.program_name, program_type: row.program_type, balance: balance == null ? "" : fmtNum(balance),
    points_expire_on: row.points_expire_on ?? "", tier: row.tier ?? "", tier_expires_on: row.tier_expires_on ?? "",
    member_id: row.member_id ?? "", linked_card: row.linked_card ?? "", notes: row.notes ?? "", owner: row.owner ?? "",
  };
};

export type AccountSave = Omit<LoyaltyRow, "id" | "source"> & { source?: "manual" };

/** What one edit writes. An account only becomes "typed by you, now" when
 *  something an email also reports changed (balance, expiry, tier): that keeps
 *  the last email from undoing the edit, while fixing a membership number
 *  never makes an old emailed balance look fresh. */
export function accountSave(form: AccountForm, before: LoyaltyRow | null, now: Date): Typed<AccountSave> {
  const name = form.program_name.trim();
  if (!name) return { ok: false, error: "Choose a programme." };
  const balance = parseBalance(form.balance);
  if (!balance.ok) return balance;
  for (const day of [form.points_expire_on, form.tier_expires_on]) {
    if (day && !validDay(day)) return { ok: false, error: "That date isn’t a real day." };
  }
  const text = (s: string) => s.trim() || null;
  const typed = !before || balance.value !== balanceOf(before) || (form.points_expire_on || null) !== before.points_expire_on
    || text(form.tier) !== before.tier;
  // A date he types is right as of today; later proof in an email can still move it on.
  const dated = (form.points_expire_on || null) !== (before?.points_expire_on ?? null);
  return {
    ok: true,
    value: {
      program_name: name, program_type: form.program_type, points_balance: balance.value,
      points_expire_on: form.points_expire_on || null, tier: text(form.tier), tier_expires_on: form.tier_expires_on || null,
      member_id: text(form.member_id), linked_card: text(form.linked_card), notes: text(form.notes), owner: text(form.owner),
      ...(dated ? { expiry_as_of: form.points_expire_on ? istDay(now) : null, expiry_worked_out: false } : {}),
      updated_at: typed ? now.toISOString() : before.updated_at,
      ...(typed ? { source: "manual" as const } : {}),
    },
  };
}

/** True when a month between the saved balance and the last statement has no
 *  email, so the total would be short without saying so. A closing day can
 *  move by a day or two. */
export function monthMissing(answer: PickFigure): boolean {
  if (answer.pick !== "earned" || !answer.base) return false;
  const days = [answer.base.as_of, ...answer.statements.map((s) => s.closed_on)];
  return days.slice(1).some((close, i) => {
    const [y, m, d] = close.split("-").map(Number);
    const monthBefore = Date.UTC(y, m - 2, Math.min(d, new Date(Date.UTC(y, m - 1, 0)).getUTCDate()));
    return monthBefore - Date.parse(days[i]) > 2 * 86400000;
  });
}

/** What to save once a figure is chosen in every opened statement. */
export function pickedBalance(answer: PickFigure, figures: number[]): Typed<{ balance: number; as_of: string; notes: string }> {
  const as_of = answer.statements.at(-1)?.closed_on;
  if (!as_of || figures.length !== answer.statements.length) return { ok: false, error: "Choose a figure for every statement." };
  const sum = figures.reduce((a, b) => a + b, 0);
  if (answer.pick === "balance") return { ok: true, value: { balance: figures[figures.length - 1], as_of, notes: "From the statement you unlocked" } };
  if (!answer.base) return { ok: false, error: "Type this card’s balance first." };
  const balance = answer.base.balance + sum;
  if (balance < 0) return { ok: false, error: "That takes the balance below zero, so type the real one instead." };
  return { ok: true, value: { balance, as_of, notes: estimateNote(answer.base, sum) } };
}

// ── Needs you ───────────────────────────────────────────────────────────────

export type Need = { id: string; who: string; text: string } & (
  | { action: "account"; target: string }
  | { action: "voucher"; target: string }
  | { action: "balance"; target: string }
  | { action: "unlock"; card: PointsCard; /** Said until he opens the password box. */ locked: string }
);

const when = (days: number, on: string) =>
  days < 0 ? `expired on ${fmtDate(on)}` : days === 0 ? "expire today" : days === 1 ? "expire tomorrow" : `expire on ${fmtDate(on)}`;

/** `count`: how many months one unlock will read, for a card whose statements only add to a balance. */
export type LockedStatement = { card_id: string; closed_on: string; count?: number };

/** Everything waiting on him, most urgent first. `expiring` is the same list
 *  the menu's badge counts, so the badge and this list can't disagree. */
export function needsYou(opts: {
  expiring: ExpiringItem[]; loyalty: LoyaltyRow[]; cards: PointsCard[];
  next: Partial<Record<ProgramKey, Batch>>; statements: LockedStatement[];
}): Need[] {
  const out: Need[] = opts.expiring.map((item): Need => {
    const id = item.id.slice(item.id.indexOf(":") + 1);
    if (item.kind === "voucher") {
      return { id: item.id, who: item.label, action: "voucher", target: id, text: `${item.detail ?? "certificate"} ${when(item.days, item.expires_on).replace(/^expire /, "expires ")}.` };
    }
    const row = opts.loyalty.find((l) => l.id === id);
    const program = row ? matchProgram(row.program_name) : null;
    const batch = program && !row?.owner ? opts.next[program] : undefined;
    const known = batch?.on === item.expires_on ? batch.amount : null;
    const unit = item.unit ?? "points", whose = row?.owner ? "the" : "your";
    // A saved date may cover only part of a balance, so the full balance is
    // never claimed unless the email said how many.
    return {
      id: item.id, who: item.label, action: "account", target: `${item.kind === "miles" ? "account" : "card"}:${id}`,
      text: known != null ? `${fmtNum(known)} ${unit} ${when(item.days, item.expires_on)}.` : `Some or all of ${whose} ${unit} ${item.days < 0 ? `may have ${when(item.days, item.expires_on)}` : `may ${when(item.days, item.expires_on)}`}.`,
    };
  });
  for (const s of opts.statements) {
    const card = opts.cards.find((c) => c.id === s.card_id);
    // Once his saved balance is as new as the statement, there is nothing left to unlock.
    if (!card || (card.as_of && card.as_of >= s.closed_on)) continue;
    const many = (s.count ?? 1) > 1;
    out.push({
      id: `statement:${s.card_id}`, who: cardFullName(card), action: "unlock", card,
      text: `has ${many ? `${s.count} newer statements` : card.as_of ? "a newer statement" : "a statement"}, to ${fmtDate(s.closed_on)}.`,
      locked: many ? "They’re locked, so they need their password." : "It’s locked, so it needs its password.",
    });
  }
  for (const card of opts.cards) {
    if (statementGives(card.product_key) === "earned" && card.balance == null) {
      out.push({ id: `start:${card.id}`, who: cardFullName(card), action: "balance", target: `card:${card.id}`, text: "needs its balance typed once, from the bank’s app. After that, each statement adds what you earned." });
    }
  }
  return out;
}

/** "Read 6 emails. 2 balances updated." */
export function emailCheckText(r: { read: number; updated: number; unreadable: number; left: number }): string {
  const parts = [
    r.read === 0 ? "No new points emails." : `Read ${r.read} new email${r.read === 1 ? "" : "s"}.`,
    r.updated > 0 ? `${r.updated} balance${r.updated === 1 ? "" : "s"} updated.` : r.read > 0 ? "Your balances were already up to date." : "",
    r.unreadable > 0 ? `${r.unreadable} couldn’t be read.` : "",
    r.left > 0 ? `${r.left} more are waiting, so check again.` : "",
  ];
  return parts.filter(Boolean).join(" ");
}

/** When his email was last read, and what's wrong if it wasn't. Problems with
 *  a programme's rules page aren't email problems; the alerts list has those. */
export function emailState(r: { finished_at: string | null; last_success_at: string | null; errors: string[] }, now: Date): { at: string | null; problem: string | null } {
  if (r.errors.some((e) => e.startsWith("Mailbox:"))) return { at: r.last_success_at, problem: "The daily check couldn’t open your mailbox." };
  const late = !r.finished_at || now.getTime() - Date.parse(r.finished_at) > 36 * 3600000;
  return { at: r.finished_at, problem: late ? "The daily email check hasn’t run lately, so balances may be behind." : null };
}

/** "Today, 28 Dec 2026", "23,067 on 31 May 2027". `alone` is for a phone, where
 *  no column heading says what the date means. */
export function expiryText(batch: Batch, now: Date): { text: string; alone: string; urgent: boolean } {
  const days = daysUntil(batch.on, now);
  const day = days === 0 ? `Today, ${fmtDate(batch.on)}` : days < 0 ? `Expired ${fmtDate(batch.on)}` : `${batch.about ? "About " : ""}${fmtDate(batch.on)}`;
  const text = batch.amount != null && days > 0 ? `${fmtNum(batch.amount)} on ${day}` : day;
  return { text, alone: days < 0 ? text : `Expires ${text.replace(/^(Today|About)/, (w) => w.toLowerCase())}`, urgent: days <= 30 };
}

/** "15 Dec", or "15 Oct 2025" once the year isn't this one. */
export function shortDay(day: string, now: Date): string {
  const full = fmtDate(day), year = ` ${now.getFullYear()}`;
  return full.endsWith(year) ? full.slice(0, -year.length) : full;
}

export const cashbackNote = (names: string[]) =>
  (names.length ? `${listOf(names)} ${names.length === 1 ? "pays" : "pay"} cashback, so there are no points to move.` : null);
