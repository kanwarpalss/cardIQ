// "Unlock and update" in Points → My points. These banks only state a card's
// points inside a locked PDF, so the person types its password; it is used
// once, in memory, and never logged or stored.

import { fmtDate, fmtNum } from "@/lib/format";
import { readStatementDates, type StatementCard, type StatementMail } from "@/lib/statements/email-dates";
import { readAxisPoints, readHdfcPoints } from "./statement-points";

const DAY = 86400000;
/** Balances saved within this many days of a statement's close came from it:
 *  Axis states only the month, so its closing day can be out by a day or two. */
const SAME_STATEMENT_DAYS = 5;
/** Statement emails are searched two years back, so an older starting balance
 *  would miss months without anyone noticing. */
const OLDEST_START_DAYS = 700;
/** Each statement takes a few seconds to fetch. The rest wait for the next unlock. */
const MOST_AT_ONCE = 6;

export const POINTS_PROGRAM: Record<string, string> = { axis: "EDGE Rewards", hdfc: "HDFC Reward Points" };
const bankOf = (productKey: string) => productKey.split("_")[0];

/** What a card's statement PDF gives:
 *   read    the balance, in a layout cardIQ knows and checks
 *   pick    the balance, in a layout nobody has seen opened yet: the person taps it
 *   earned  only the month's points (ICICI). They reach the balance on the
 *           statement date (icici.bank.in, rewards page), so a typed balance
 *           plus every later statement is right until points are redeemed
 *  Cards left out: HDFC Swiggy pays cashback, and no HSBC Premier statement
 *  reaches this mailbox. */
const STATEMENTS: Record<string, "read" | "pick" | "earned"> = {
  axis_magnus_burgundy: "read",
  hdfc_infinia: "read",
  hsbc_travelone: "pick",
  icici_emeralde_private_metal: "earned",
};
export const statementGives = (productKey: string) => STATEMENTS[productKey] ?? null;

/** Starts the note of a balance worked out from monthly points, so the screen can say "about". */
const ESTIMATE = "About: ";
export const isEstimate = (notes: string | null | undefined) => !!notes?.startsWith(ESTIMATE);
export const estimateNote = (from: { balance: number; as_of: string }, earned: number) =>
  `${ESTIMATE}${fmtNum(from.balance)} on ${fmtDate(from.as_of)}, ${earned < 0 ? "less" : "plus"} ${fmtNum(Math.abs(earned))} from statements since`;

export type Statement = { mail: StatementMail; closed_on: string };

/** Every statement email about one card, oldest first, one per closing date.
 *  Which card an email is about is decided in one place, email-dates.ts. */
export function statementsOf(cards: StatementCard[], mails: StatementMail[], cardId: string): Statement[] {
  const byClose = new Map<string, Statement>();
  for (const mail of mails) {
    const closed_on = readStatementDates(cards, [mail]).get(cardId)?.closes.at(-1);
    if (closed_on) byClose.set(closed_on, { mail, closed_on });
  }
  return [...byClose.values()].sort((a, b) => a.closed_on.localeCompare(b.closed_on));
}

export function newerThanSaved(closedOn: string, savedAsOf: string | null): boolean {
  return !savedAsOf || Date.parse(closedOn) - Date.parse(savedAsOf) > SAME_STATEMENT_DAYS * DAY;
}

/** The statements worth opening for a card, oldest first: the newest one when it
 *  prints a balance, or every one since the saved balance when it prints only
 *  what was earned. Without a saved balance there is nothing to add to. */
export function waitingStatements(cards: StatementCard[], mails: StatementMail[], card: StatementCard, savedAsOf: string | null, now: Date): Statement[] {
  const all = statementsOf(cards, mails, card.id);
  if (statementGives(card.product_key) !== "earned") return all.slice(-1).filter((s) => newerThanSaved(s.closed_on, savedAsOf));
  if (!savedAsOf || now.getTime() - Date.parse(savedAsOf) > OLDEST_START_DAYS * DAY) return [];
  // A statement sent again with its date corrected is the same month: only the later one counts.
  const months = all.filter((s, i) => !all[i + 1] || newerThanSaved(all[i + 1].closed_on, s.closed_on));
  return months.filter((s) => s.closed_on > savedAsOf).slice(0, MOST_AT_ONCE);
}

/** HSBC attaches its terms, unlocked, beside the statement. Opening those with
 *  any password "works", so only the statement itself may be tried. */
const FILE_NAME: Record<string, RegExp> = { hsbc: /^20\d{6}\.pdf$/i, icici: /^\d{4}X+\d{4}_.*\.pdf$/i };
export const isStatementFile = (productKey: string, name: string) => FILE_NAME[bankOf(productKey)]?.test(name.trim()) ?? true;

/** The balance in an opened statement, or null when it isn't this card's or
 *  its own arithmetic doesn't add up. */
export function readStatementPoints(card: StatementCard, rows: string[]): { balance: number; as_of: string } | null {
  if (bankOf(card.product_key) === "axis") return readAxisPoints(rows);
  if (bankOf(card.product_key) !== "hdfc") return null;
  const r = readHdfcPoints(rows);
  return r && r.last4 === card.last4 ? { balance: r.balance, as_of: r.as_of } : null;
}
