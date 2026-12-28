// "Unlock and update" in Points → My points. Axis and HDFC only state a card's
// points balance inside a locked PDF, so the person types its password; it is
// used once, in memory, and never logged or stored.

import { transferSpecFor } from "@/lib/transfer-partners/cards";
import { readStatementDates, type StatementCard, type StatementMail } from "@/lib/statements/email-dates";
import { readAxisPoints, readHdfcPoints } from "./statement-points";

/** Balances saved within this many days of a statement's close came from it:
 *  Axis states only the month, so its closing day can be out by a day or two. */
const SAME_STATEMENT_DAYS = 5;

export const POINTS_PROGRAM: Record<string, string> = { axis: "EDGE Rewards", hdfc: "HDFC Reward Points" };
const bankOf = (productKey: string) => productKey.split("_")[0];

/** Cards whose statement PDF prints a points balance this app can read. A
 *  cashback card (HDFC Swiggy) has a statement but no points in it. */
export const statementHasPoints = (productKey: string) => {
  const spec = transferSpecFor(productKey);
  return bankOf(productKey) in POINTS_PROGRAM && !!spec && !spec.none_reason;
};

export type NewestStatement = { mail: StatementMail; closed_on: string };

/** The newest statement email about one card. Which card an email is about is
 *  decided in one place, email-dates.ts. */
export function newestStatement(cards: StatementCard[], mails: StatementMail[], cardId: string): NewestStatement | null {
  let best: NewestStatement | null = null;
  for (const mail of mails) {
    const closed_on = readStatementDates(cards, [mail]).get(cardId)?.closes.at(-1);
    if (closed_on && (!best || closed_on > best.closed_on)) best = { mail, closed_on };
  }
  return best;
}

export function newerThanSaved(closedOn: string, savedAsOf: string | null): boolean {
  return !savedAsOf || Date.parse(closedOn) - Date.parse(savedAsOf) > SAME_STATEMENT_DAYS * 86400000;
}

/** The balance in an opened statement, or null when it isn't this card's or
 *  its own arithmetic doesn't add up. */
export function readStatementPoints(card: StatementCard, rows: string[]): { balance: number; as_of: string } | null {
  if (bankOf(card.product_key) === "axis") return readAxisPoints(rows);
  if (bankOf(card.product_key) !== "hdfc") return null;
  const r = readHdfcPoints(rows);
  return r && r.last4 === card.last4 ? { balance: r.balance, as_of: r.as_of } : null;
}
