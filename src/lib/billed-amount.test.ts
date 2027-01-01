import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";
import { billedPaise, withBilledAmount } from "./billed-amount";

const row = { id: "a", amount_inr: 900, txn_type: "debit" };

describe("the statement's amount wins", () => {
  it("replaces the alert's amount once a statement has billed it", () => {
    expect(withBilledAmount({ ...row, statement_amount_inr: "1,012.35", statement_txn_on: "2026-12-02" })).toEqual({ ...row, amount_inr: 1012.35 });
    expect(withBilledAmount({ ...row, statement_amount_inr: 1012.35, statement_txn_on: "2026-12-02" }).amount_inr).toBe(1012.35);
  });
  it.each([
    ["no statement yet", {}], ["empty columns", { statement_amount_inr: null, statement_txn_on: null }], ["a zero", { statement_amount_inr: 0, statement_txn_on: "2026-12-02" }],
    ["a negative", { statement_amount_inr: -5, statement_txn_on: "2026-12-02" }], ["an amount with no day", { statement_amount_inr: 5, statement_txn_on: null }],
    ["an impossible day", { statement_amount_inr: 5, statement_txn_on: "2026-02-31" }], ["text", { statement_amount_inr: "n/a", statement_txn_on: "2026-12-02" }],
  ])("keeps the alert's amount with %s", (_name, proof) => {
    expect(billedPaise(proof)).toBeNull();
    expect(withBilledAmount({ ...row, ...proof })).toEqual(row);
  });
});

it("both spend screens use it, and orders are matched on the alert's amount first", () => {
  const all = readFileSync("src/app/api/transactions/all/route.ts", "utf8");
  expect(all.indexOf("withBilledAmount)")).toBeGreaterThan(all.indexOf("ordersWithValidReviewCharge(\n"));
  expect(readFileSync("src/app/api/transactions/month/route.ts", "utf8")).toContain("transactions.rows.map(withBilledAmount)");
});
