import { describe, expect, it } from "vitest";
import { planStoredOrderRepair, type StoredOrder, type StoredReceipt } from "./stored-order-recovery";

// Synthetic fixtures only.
const USER = "synthetic-user";
const mail = (p: Partial<StoredReceipt> = {}): StoredReceipt => ({
  user_id: USER, gmail_message_id: "synthetic-mail", raw_from: "noreply@swiggy.in", raw_subject: "Your Swiggy Instamart order was delivered",
  raw_body: "Order id: 12345678 Order Items 1 x Synthetic oats ₹100.00 Order Summary Grand Total ₹110.00",
  internal_date: Date.parse("2026-11-01T12:00:00Z"), ...p,
});
const shop = (p: Partial<StoredReceipt> = {}) => mail({
  raw_from: "Oak Tray <orders@oaktray.example>", raw_subject: "Order #OT1001 confirmed",
  raw_body: "Order #OT1001\n\nOrder summary\n\nWalnut Pen Tray\n\nQty : 1\n\nMRP ₹ 2,500\n\nTotal MRP\n\nMRP ₹ 2,500\n\nTotal Due\n\nMRP ₹ 2,200\n", ...p,
});
const order = (p: Partial<StoredOrder> = {}): StoredOrder => ({
  id: "o", gmail_message_id: "synthetic-mail", source: "generic", kind: "order", merchant_name: "Oak Tray", order_ref: "OT1001", total_amount: 2500,
  card_paid_amount: null, voucher_paid_amount: null, voucher_brand_key: null, payment_evidence: null, items: [{ name: "Sofa MRP", price: 9000 }],
  txn_id: null, review_status: "unmatched", order_at: "2026-11-01T12:00:00Z", ...p,
});
const plan = (mails: StoredReceipt[], orders: StoredOrder[] = []) => planStoredOrderRepair(mails, orders, USER);

describe("adding receipts that were downloaded but never saved", () => {
  it("adds each once, with its original date", () => {
    const { inserts } = plan([mail(), mail()]);
    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toMatchObject({ order_at: "2026-11-01T12:00:00.000Z", total_amount: 110 });
  });
  it("ignores another account, bad dates, and lookalike or never-a-shop senders", () => {
    for (const patch of [{ user_id: "other" }, { internal_date: "bad" }, { internal_date: 0 }, { raw_from: "help@gyftr.com" }, { raw_from: "alerts@icici.bank.in" }, { raw_from: "track@delhivery.com" }])
      expect(plan([mail(patch)]).inserts).toEqual([]);
  });
});

describe("correcting what an older reader got wrong", () => {
  it("fixes the amount and the items of an unlinked order", () => {
    const { updates } = plan([shop()], [order()]);
    expect(updates).toHaveLength(1);
    expect(updates[0].patch).toMatchObject({ total_amount: 2200 });
    expect(updates[0].patch.items?.[0].name).toContain("Walnut Pen Tray");
  });
  it("keeps good stored items, which may have come from the richer original", () => {
    const { updates } = plan([shop()], [order({ items: [{ name: "Walnut Pen Tray, Brown", price: 2200 }] })]);
    expect(updates[0].patch.items).toBeUndefined();
  });
  it("only fills in items on a confirmed link, never the amount it rests on", () => {
    const { updates } = plan([shop()], [order({ txn_id: "t", review_status: "confirmed", items: [] })]);
    expect(Object.keys(updates[0].patch)).toEqual(["items"]);
  });
  it.each([{ payment_evidence: "manual" }, { match_reviewed_at: "2026-12-01T00:00:00Z" }])("leaves KP's own decision alone: %j", (decided) => {
    expect(plan([shop()], [order({ ...decided, items: [{ name: "Walnut Pen Tray" }] })]).updates).toEqual([]);
  });
  it("leaves a rejected order completely alone", () => expect(plan([shop()], [order({ review_status: "rejected", items: [] })]).updates).toEqual([]));
  it("does not erase a voucher split worked out earlier", () => {
    const split = { total_amount: 2200, card_paid_amount: 200, voucher_paid_amount: 2000, voucher_brand_key: "oaktray", payment_evidence: "inferred_split" };
    expect(plan([shop()], [order({ ...split, items: [{ name: "Walnut Pen Tray" }] })]).updates).toEqual([]);
  });
  it("has nothing left to do the second time", () => {
    const before = order();
    const { updates } = plan([shop()], [before]);
    expect(plan([shop()], [{ ...before, ...updates[0].patch }]).updates).toEqual([]);
  });
});

describe("rows that were never purchases", () => {
  const reply = shop({ raw_from: "Asha Rao <asha@gmail.com>", raw_subject: "Re: Order #OT1001 confirmed" });
  it("takes a personal reply out of matching without deleting it", () => {
    expect(plan([reply], [order({ txn_id: "t", review_status: "pending" })]).notPurchases[0].patch).toEqual({ review_status: "rejected", txn_id: null });
  });
  it("does not undo a confirmed link", () => expect(plan([reply], [order({ txn_id: "t", review_status: "confirmed" })]).notPurchases).toEqual([]));
});
