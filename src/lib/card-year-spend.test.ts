import { expect, it, vi } from "vitest";
import { cardYearSpend, parseRupees, spendAccounts, type CardYearTxn, type SpendCard } from "./card-year-spend";

// Made-up endings: the real chains are locked in private-details.ts.
vi.mock("./private-details", () => ({ reissuedCards: () => [["7705", "0724", "7206"], ["0245", "7619", "7402"], ["7806", "7831"]] }));

const card: SpendCard = {
  id: "card", last4: "7402", product_key: "hdfc_infinia", nickname: null, anniversary_date: "2000-04-01",
};
const now = new Date("2026-12-25T17:00:00Z");
const txn = (patch: Partial<CardYearTxn> = {}): CardYearTxn => ({
  card_last4: card.last4, txn_at: "2026-05-01T00:00:00Z", txn_type: "debit",
  gmail_message_id: "synthetic", amount_inr: 10, ...patch,
});

it("cuts at midnight in India and puts statement dates and billed rupees ahead of alert values", () => {
  const [account] = cardYearSpend([card], [
    txn({ txn_at: "2026-03-31T18:29:59.999Z", amount_inr: 20 }),
    txn({ txn_at: "2026-03-31T18:30:00.000Z", amount_inr: 30 }),
    txn({ txn_at: "2026-04-02T00:00:00Z", amount_inr: 99, statement_txn_on: "2026-03-31", statement_amount_inr: 70 }),
    txn({ gmail_message_id: "stmt:synthetic", amount_inr: 12 }),
  ], [], now);
  expect(account.years).toMatchObject([
    { start: "2026-04-01", end: "2027-03-31", purchases: 42, statementEntries: 1, otherEntries: 1 },
    { start: "2025-04-01", end: "2026-03-31", purchases: 90, statementEntries: 1, otherEntries: 1 },
  ]);
});

it("counts a card whose statements print a newer number than its alerts as one account", () => {
  const card = { id: "s", product_key: "hdfc_swiggy", nickname: null, last4: "7806", anniversary_date: null };
  expect(spendAccounts([card])).toEqual([{ card, last4s: ["7806", "7831"] }]);
  // The same number on another product is a different account.
  expect(spendAccounts([{ ...card, product_key: "hdfc_infinia" }])[0].last4s).toEqual(["7806"]);
});

it("combines verified reissued card numbers once and keeps paise exact", () => {
  const [account, extra] = cardYearSpend([{ ...card, id: "old", last4: "0245" }, card], [
    txn({ card_last4: "0245", amount_inr: 0.10 }),
    txn({ card_last4: "7619", amount_inr: 0.20 }),
    txn({ card_last4: "7402", amount_inr: 0.01, txn_type: "credit" }),
    txn({ amount_inr: 1000, txn_at: "2026-12-26T00:00:00Z" }),
  ], [], now);
  expect(extra).toBeUndefined();
  expect(account.card.id).toBe("card");
  expect(account.years[0]).toMatchObject({ purchases: 0.30, refunds: 0.01, statementEntries: 0, otherEntries: 3 });
});

it("lets a gap year be edited and limits an override to exactly the saved dates", () => {
  const calendar = { ...card, anniversary_date: null };
  const manual = { card_id: card.id, year_start: "2025-01-01", year_end: "2025-12-31", purchases_inr: 200, refunds_inr: 40 };
  const [account] = cardYearSpend([calendar], [txn({ txn_at: "2024-04-01T00:00:00Z" })], [manual], now);
  expect(account.years.map(row => [row.start, row.purchases, row.override])).toEqual([
    ["2026-01-01", 0, null], ["2025-01-01", 0, manual], ["2024-01-01", 10, null],
  ]);
  expect(cardYearSpend([card], [], [manual], now)[0].years.every(row => !row.override)).toBe(true);
});

it("clamps leap-day anniversaries without applying a February 28 override to a different year span", () => {
  const manual = { card_id: card.id, year_start: "2023-02-28", year_end: "2024-02-27", purchases_inr: 50, refunds_inr: 10 };
  const [account] = cardYearSpend([{ ...card, anniversary_date: "2000-02-29" }], [
    txn({ txn_at: "2023-05-01T00:00:00Z" }),
  ], [manual], now);
  expect(account.years.find(row => row.start === "2023-02-28")).toMatchObject({ end: "2024-02-28", override: null });
});

it.each(["", null, -1, "2.001", "1e4", Infinity, "10000000000"])("refuses invalid rupee edit %s", value => {
  expect(parseRupees(value)).toBeNull();
});

it("accepts a pasted Indian rupee amount without accepting malformed grouping", () => {
  expect(parseRupees("₹12,34,567.50")).toBe(123456750);
  expect(parseRupees("₹1,,25,000")).toBeNull();
});
