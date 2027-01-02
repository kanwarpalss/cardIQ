// What the Statements screen shows, worked out from the saved records: which banks are
// waiting for a password, what each checked statement changed, and what is worth a look.

import type { Finding } from "../controls/rules";
import { cardShort, listOf } from "../points/labels";
import type { StatementCheck, StatementChecks, WaitingStatement } from "./checks";
import { bankName } from "./families";
import { passwordHints, type PasswordHint } from "./password-hints";

/** Card numbers that replaced one another, oldest first. */
type Chains = readonly (readonly string[])[];
export type DeskCard = { last4: string; product_key: string; nickname: string | null };
export type BankToCheck = {
  family: string; bank: string;
  /** "Infinia ••02 and Swiggy ••17", or "" when the emails don't say. */
  cards: string;
  count: number;
  /** "Nov and Dec" */
  months: string;
  hints: PasswordHint[];
};
export type Change = { id: string; on: string; merchant: string; amount: number; kind: "charge" | "refund" | "fee" | "fee_back" };
export type CheckedStatement = {
  key: string; family: string; bank: string; cards: string; received_on: string;
  result: StatementCheck["result"]; total_due: number | null; lines: number; no_alert: number; changes: Change[];
};
export type LookItem = { key: string; rank: 1 | 2 | 3; topic: string; text: string };

const monthShort = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" });

/** A printed ending ("02", "7402") as the name KP knows the card by. Replaced numbers count as the card that replaced them. */
export function printedCardName(digits: string, family: string, cards: DeskCard[], chains: Chains): string {
  const mine = cards.filter((c) => c.product_key.split("_")[0] === family);
  const hits = mine.filter((c) => c.last4.endsWith(digits));
  const found = hits.length ? hits : mine.filter((c) => chains.some((chain) => chain.includes(c.last4) && chain.some((n) => n.endsWith(digits))));
  // Two cards ending the same way: say the digits, not a guess.
  return found.length === 1 ? `${found[0].nickname?.trim() || cardShort(found[0].product_key)} ••${digits}` : `••${digits}`;
}

/** One entry per bank, most statements first, so one password opens all of a bank's months. */
export function banksToCheck(waiting: WaitingStatement[], cards: DeskCard[], chains: Chains): BankToCheck[] {
  const byBank = new Map<string, WaitingStatement[]>();
  for (const w of waiting) byBank.set(w.family, [...(byBank.get(w.family) ?? []), w]);
  return [...byBank].map(([family, list]) => {
    const names = [...new Set(list.map((w) => {
      const rest = w.label.slice(bankName(family).length).trim();
      return rest.startsWith("••") ? printedCardName(rest.slice(2), family, cards, chains) : rest;
    }).filter(Boolean))];
    return {
      family, bank: bankName(family), cards: listOf(names), count: list.length,
      months: listOf([...new Set(list.map((w) => monthShort(w.received_on)))]),
      hints: passwordHints({ product_key: family, last4: "1234", owner: null }),
    };
  }).sort((a, b) => b.count - a.count || a.bank.localeCompare(b.bank));
}

type Row = { id: string; gmail_message_id: string; txn_at: string; merchant: string | null; amount_inr: unknown; txn_type: string };

/** Every checked statement, newest first, with the rows it added. */
export function checkedStatements(checks: StatementChecks, rows: Row[], cards: DeskCard[], chains: Chains): CheckedStatement[] {
  const added = new Map<string, Change[]>();
  for (const r of rows) {
    const [, statement, mark] = r.gmail_message_id.split(":");
    const fee = mark === "fees", back = r.txn_type === "credit";
    added.set(statement, [...(added.get(statement) ?? []), {
      id: r.id, on: new Date(Date.parse(r.txn_at) + 5.5 * 3600e3).toISOString().slice(0, 10), merchant: r.merchant ?? "An unnamed shop", amount: Number(r.amount_inr),
      kind: fee ? (back ? "fee_back" : "fee") : back ? "refund" : "charge",
    }]);
  }
  return Object.values(checks.checks).sort((a, b) => b.received_on.localeCompare(a.received_on) || a.family.localeCompare(b.family)).map((c) => ({
    key: c.gmail_id, family: c.family, bank: bankName(c.family),
    cards: listOf([...new Set(c.cards.map((n) => printedCardName(n, c.family, cards, chains)))]),
    received_on: c.received_on, result: c.result, total_due: c.total_due, lines: c.lines,
    no_alert: c.concerns.filter((x) => x.kind === "no_alert").length,
    changes: (added.get(c.gmail_id) ?? []).sort((a, b) => a.on.localeCompare(b.on) || a.merchant.localeCompare(b.merchant)),
  }));
}

const TOPICS: [RegExp, string][] = [
  [/^bill_|^late_fee$|^interest$/, "Bill"],
  [/^points_/, "Points"],
  [/^refund_/, "Refund"],
  [/^untracked_card$|^unknown_card$|^no_statement$|^didnt_balance$/, "Card"],
  [/fee|cash_advance|over_limit|rupee_billing/, "Fee"],
];

/** Most urgent first, each thing once. */
export function worthALook(findings: Finding[]): LookItem[] {
  const seen = new Set<string>();
  return findings.filter((f) => !seen.has(f.key) && seen.add(f.key)).sort((a, b) => a.rank - b.rank || b.amount - a.amount)
    .map((f) => ({ key: f.key, rank: f.rank, topic: TOPICS.find(([re]) => re.test(f.rule))?.[1] ?? "Charge", text: f.text }));
}
