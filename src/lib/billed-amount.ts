// The card statement is the source of truth for what KP pays. An alert only says
// what the shop asked for: a hotel hold, a tip or a currency rate can change it
// before the bank bills it.
//
// Matching orders to charges must keep using the alert's amount, because that is
// what the shop's receipt says. So this is applied where totals are shown, never
// before matching.
import { parseRupees } from "./format";
import { validDay } from "./rewards/dates";

export type BilledProof = { statement_amount_inr?: unknown; statement_txn_on?: unknown };

/** Columns the proof lives in (migration 027). */
export const BILLED_COLUMNS = ["statement_amount_inr", "statement_txn_on"] as const;

/** What a checked statement billed, in paise, or null when no statement has shown this charge. */
export function billedPaise(row: BilledProof): number | null {
  if (typeof row.statement_txn_on !== "string" || !validDay(row.statement_txn_on)) return null;
  return parseRupees(row.statement_amount_inr) || null;
}

/** The row with the billed amount in place of the alert's, and the proof columns dropped. */
export function withBilledAmount<T extends object>(row: T & BilledProof): Omit<T, keyof BilledProof> {
  const { statement_amount_inr, statement_txn_on, ...rest } = row;
  const paise = billedPaise({ statement_amount_inr, statement_txn_on });
  return paise === null ? rest : { ...rest, amount_inr: paise / 100 };
}
