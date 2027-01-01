import { expect, it } from "vitest";
import { proposalReason, reviewGap, reviewMerchant } from "./review-presentation";
import { importedOrderCoverage } from "./order-coverage";
it("shows real elapsed hours across midnight and never calls 35 hours same day", () => {
  expect(reviewGap("2026-01-01T23:30:00Z", "2026-01-02T00:30:00Z")).toBe("1h apart");
  expect(reviewGap("2026-01-01T00:00:00Z", "2026-01-02T11:00:00Z")).toBe("1d 11h apart");
  expect(reviewGap("2026-01-01T00:00:00Z", "2026-01-01T05:30:00+05:30")).toBe("Less than 1 min apart");
  expect(reviewGap("bad", "2026-01-01")).toBe("Time unavailable");
});
it("condenses duplicated merchant and refund boilerplate without changing stored facts", () => {
  expect(reviewMerchant("Synthetic Synthetic RRN for refund ID: synthetic", "Online")).toBe("Synthetic");
});
it("coverage counts purchase imports only, never later refunds or delivery notices", () => {
  expect(importedOrderCoverage([
    {source:"amazon",kind:"order",gmail_message_id:"amazon-csv:synthetic",order_at:"2026-07-20T00:00:00Z"},
    {source:"amazon",kind:"refund",gmail_message_id:"email",order_at:"2026-11-09T00:00:00Z"},
    {source:"amazon",kind:"order",gmail_message_id:"email",order_at:"2026-11-09T00:00:00Z"},
  ])).toEqual([{source:"amazon",latest:"2026-07-20T00:00:00.000Z"},{source:"blinkit",latest:null}]);
});
it("says why a likely match needs a yes, without inventing minutes for a date-only alert", () => {
  const order = { id: "o", source: "generic" as const, kind: "order" as const, merchant_name: "Oak Tray", total_amount: 873, order_at: "2026-11-08T13:11:40Z", match_confidence: "medium" };
  const charge = { id: "t", merchant: "Lifestyle99", amount_inr: 873, txn_type: "debit" as const, txn_at: "2026-11-08T13:11:10Z" };
  expect(proposalReason(order, charge)).toBe("Same amount, less than 1 min apart. Merchant names differ.");
  expect(proposalReason(order, { ...charge, txn_at: "2026-11-08T06:30:00+00:00" })).toBe("Same amount. Merchant names differ.");
});
