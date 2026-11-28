import { expect, it } from "vitest";
import { reviewGap, reviewMerchant } from "./review-presentation";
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
