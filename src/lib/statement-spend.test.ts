import { expect, it, vi } from "vitest";
import type { CardYearTxn, SpendCard } from "./card-year-spend";
import { statementOptions } from "./statement-periods";
import { cardStatementSpend } from "./statement-spend";

// Made-up endings: the real chains are locked in private-details.ts.
vi.mock("./private-details", () => ({ reissuedCards: () => [["7705", "0724", "7206"], ["0245", "7619", "7402"]] }));

const now = new Date("2026-12-26T09:00:00Z");
const card: SpendCard = { id: "card", last4: "7301", product_key: "axis_magnus_burgundy", nickname: null, anniversary_date: null };
const txn = (patch: Partial<CardYearTxn>): CardYearTxn => ({
  card_last4: card.last4, txn_at: "2026-12-01T00:00:00Z", txn_type: "debit", gmail_message_id: "synthetic", amount_inr: 10, ...patch,
});
const windows = (closes: string[], today: string, first: string, day: number | null = null) =>
  statementOptions(day, today, first, closes).map(({ value, from, to }) => [value, from, to]);

it("puts a purchase on the closing day, in India, in the statement that closes that day", () => {
  const [account] = cardStatementSpend([card], [
    txn({ txn_at: "2026-11-18T18:29:59Z", amount_inr: 100 }), // 18 Nov, 23:59 in India
    txn({ txn_at: "2026-11-18T18:30:00Z", amount_inr: 200 }), // 19 Nov
    txn({ txn_at: "2026-12-18T10:00:00Z", amount_inr: 300 }),
    txn({ txn_at: "2026-12-10T10:00:00Z", amount_inr: 50, txn_type: "credit" }),
    txn({ txn_at: "2026-12-19T10:00:00Z", amount_inr: 4 }),
    txn({ txn_at: "2026-12-20T10:00:00Z", amount_inr: 0 }),
  ], new Map([["card", { closes: ["2026-10-18", "2026-11-18", "2026-12-18"], suggestedDay: null }]]), new Map(), now);
  expect(account.source).toBe("email");
  expect(account.periods).toMatchObject([
    { label: "Since last statement", from: "2026-12-19", to: "2026-12-26", purchases: 4, unpricedEntries: 1 },
    { label: "Dec 2026", from: "2026-11-19", to: "2026-12-18", purchases: 500, refunds: 50 },
    { label: "Nov 2026", from: "2026-10-19", to: "2026-11-18", purchases: 100, refunds: 0 },
  ]);
});

it("asks only for the card no email names, and takes the typed day for it alone", () => {
  const silent = { ...card, id: "silent", last4: "7503", product_key: "hsbc_premier" };
  const dates = new Map([
    ["card", { closes: ["2026-12-18"], suggestedDay: null }],
    ["silent", { closes: [], suggestedDay: 22 }],
  ]);
  const before = cardStatementSpend([card, silent], [], dates, new Map(), now);
  expect(before.map((a) => [a.card.id, a.source, a.suggestedDay, a.periods.length])).toEqual([
    ["card", "email", null, 1], ["silent", null, 22, 0],
  ]);
  const after = cardStatementSpend([card, silent], [], dates, new Map([["silent", 22], ["card", 5]]), now);
  expect(after.map((a) => [a.source, a.periods[0].from])).toEqual([["email", "2026-12-19"], ["typed", "2026-12-23"]]);
});

it("keeps every transaction in exactly one statement across a replaced card", () => {
  const infinia = { ...card, id: "infinia", last4: "7402", product_key: "hdfc_infinia" };
  const rows = ["2025-11-15", "2025-11-16", "2026-01-31", "2026-02-28", "2026-03-01", "2026-12-15", "2026-12-16"]
    .map((day, i) => txn({ card_last4: i < 3 ? "7619" : "7402", txn_at: `${day}T06:00:00Z`, amount_inr: 1 }));
  const [account] = cardStatementSpend([infinia], rows, new Map([["infinia", { closes: ["2026-12-15"], suggestedDay: null }]]), new Map(), now);
  expect(account.periods.reduce((sum, p) => sum + p.purchases, 0)).toBe(rows.length);
});

it("fills the newest month before its email arrives, and years before the first one", () => {
  expect(windows(["2026-10-18", "2026-11-18"], "2026-12-19", "2026-09-01")).toEqual([
    ["current", "2026-12-19", "2026-12-19"],
    ["2026-12", "2026-11-19", "2026-12-18"],
    ["2026-11", "2026-10-19", "2026-11-18"],
    ["2026-10", "2026-09-19", "2026-10-18"],
    ["2026-09", "2026-08-19", "2026-09-18"],
  ]);
});

it("uses the real date when a bank moves it, without inventing a second statement", () => {
  expect(windows(["2026-10-15", "2026-11-17", "2026-12-14"], "2026-12-20", "2026-11-01").slice(1)).toEqual([
    ["2026-12", "2026-11-18", "2026-12-14"],
    ["2026-11", "2026-10-16", "2026-11-17"],
  ]);
  // Closing around a month end: 31 Oct, 1 Dec, 31 Dec.
  expect(windows(["2026-10-31", "2026-12-01", "2026-12-31"], "2027-01-05", "2026-11-02").slice(1)).toEqual([
    ["2026-12", "2026-12-02", "2026-12-31"],
    ["2026-12-01", "2026-11-01", "2026-12-01"],
  ]);
});

it("remembers a 31st after a short February", () => {
  expect(windows(["2026-01-31", "2026-02-28"], "2026-04-01", "2026-03-05")[1]).toEqual(["2026-03", "2026-03-01", "2026-03-31"]);
});

it("ignores future and broken dates, and needs a date or a day", () => {
  expect(windows(["2026-12-26", "2027-01-18", "nonsense", "2026-02-30"], "2026-12-26", "2026-12-01")).toEqual([]);
  expect(windows([], "2026-12-26", "2026-12-01", 22)[0]).toEqual(["current", "2026-12-23", "2026-12-26"]);
});
