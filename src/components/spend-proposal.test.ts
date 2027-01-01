import { beforeEach, expect, it, vi } from "vitest";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const api = vi.hoisted(() => ({ orders: vi.fn(), transactions: vi.fn() }));
vi.mock("@/lib/orders-cache", () => ({ refreshOrdersAll: api.orders }));
vi.mock("@/lib/transactions-cache", () => ({ refreshTransactionsAll: api.transactions }));
import TransactionSpendDetails from "./TransactionSpendDetails";
import { refreshAfterDecision, saveReviewDecision } from "@/lib/review-decision";
import { isConfirmedPurchase, isProposedPurchase } from "@/lib/review-queue";
import type { OrderRow } from "./TransactionsTable";

const order: OrderRow = { id: "o", source: "generic", kind: "order", order_ref: "OT1001", merchant_name: "Oak Tray", total_amount: 873, order_at: "2026-11-08T13:11:40Z",
  items: [{ name: "Walnut watch box", price: 873 }], match_confidence: "medium", review_status: "pending" };
const transaction = { id: "t", merchant: "Lifestyle99", amount_inr: 873, txn_type: "debit" as const, txn_at: "2026-11-08T13:11:10Z" };
const show = (props: Partial<Parameters<typeof TransactionSpendDetails>[0]>) => renderToStaticMarkup(createElement("table", null,
  createElement("tbody", null, createElement(TransactionSpendDetails, { transaction, order: undefined, voucherGroups: [], ...props }) as ReactElement)));
beforeEach(() => vi.clearAllMocks());

it("asks about a likely match with its items, and never calls it confirmed", () => {
  const html = show({ proposal: order });
  for (const text of ["Was this Oak Tray?", "Walnut watch box", "Merchant names differ", "Yes, that’s it", "Not this one"]) expect(html).toContain(text);
  expect(html).not.toContain("confirmed");
});
it("a confirmed receipt wins over a proposal, and one without items says so", () => {
  const html = show({ order: { ...order, review_status: "confirmed", items: [] }, proposal: { ...order, merchant_name: "Juniper Tales" } });
  expect(html).toContain("doesn’t list the items");
  expect(html).not.toContain("Juniper Tales");
});
it("keeps proposals and confirmed purchases apart", () => {
  const kinds = (o: Parameters<typeof isProposedPurchase>[0]) => [isConfirmedPurchase(o), isProposedPurchase(o)];
  expect(kinds({ kind: "order", review_status: "pending" })).toEqual([false, true]);
  expect(kinds({ kind: "order", review_status: "confirmed" })).toEqual([true, false]);
  expect(kinds({ kind: "order", review_status: "pending", duplicate_of: "x" })).toEqual([false, false]);
  expect(kinds({ kind: "refund", review_status: "pending" })).toEqual([false, false]);
  expect(kinds({ kind: "order", review_status: "rejected" })).toEqual([false, false]);
});
it("a failed save throws in plain English; a saved one refreshes both screens", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) })));
  await expect(saveReviewDecision("o", "approve")).rejects.toThrow("Couldn't save your decision");
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 409, json: async () => ({}) })));
  await expect(saveReviewDecision("o", "reject")).rejects.toThrow("changed elsewhere");
  expect(api.orders).not.toHaveBeenCalled();
  api.orders.mockRejectedValue(new Error("offline"));
  await refreshAfterDecision();
  expect(api.transactions).toHaveBeenCalledTimes(1);
  vi.unstubAllGlobals();
});
