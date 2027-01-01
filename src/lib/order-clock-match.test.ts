import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { clockSettles, learnedBillingNames, learnedFor, matchOrderToTxn, type OrderLite, type TxnLite } from "./order-match";
import { planOrderWorkflow, type WorkflowOrder } from "./order-workflow";
import { findDuplicateOrders } from "./order-dedup";
import { isObsoleteAmazonDeliveryOrder } from "./imports/order-upload";

// Synthetic fixtures only.
const AT = "2026-11-08T12:00:00Z";
const order = (p: Partial<WorkflowOrder> = {}): WorkflowOrder => ({
  id: "o", source: "generic", kind: "order", gmail_message_id: `mail:${p.id ?? "o"}`, merchant_name: "Oak Rye", order_ref: null,
  total_amount: 500, card_paid_amount: null, voucher_paid_amount: null, voucher_brand_key: null, payment_evidence: null,
  order_at: AT, items: [{ name: "Pen tray" }], txn_id: null, review_status: "unmatched", match_confidence: null, duplicate_of: null, voucher_draws: [], ...p,
} as WorkflowOrder);
const txn = (p: Partial<TxnLite> = {}): TxnLite => ({ id: "t", merchant: "Oak Rye", amount_inr: 500, txn_type: "debit", txn_at: AT, ...p });
const run = (orders: WorkflowOrder[], txns: TxnLite[]) => planOrderWorkflow({ orders, txns, vouchers: [] }).orders;

describe("equal amounts: the charge minutes away wins over the one days away", () => {
  const near = txn({ id: "near", txn_at: "2026-11-08T12:01:00Z" });
  const lastWeek = txn({ id: "far", txn_at: "2026-11-05T12:00:00Z" });
  const match = (txns: TxnLite[], o: Partial<OrderLite> = {}) => matchOrderToTxn(order(o as Partial<WorkflowOrder>) as OrderLite, txns);

  it("confirms the near one", () => expect(match([lastWeek, near])).toEqual({ txnId: "near", confidence: "high" }));
  it("stays unsure when the other is the same afternoon", () =>
    expect(match([near, txn({ id: "b", txn_at: "2026-11-08T16:00:00Z" })])?.confidence).toBe("low"));
  it("stays unsure when nothing is close", () =>
    expect(match([lastWeek, txn({ id: "b", txn_at: "2026-11-10T12:00:00Z" })])?.confidence).toBe("low"));
  it("never trusts the clock on a row that only has a statement date", () =>
    expect(match([lastWeek, { ...near, gmail_message_id: "stmt:x" }])?.confidence).toBe("low"));
  it("needs half a day of distance, to the second", () => {
    expect(clockSettles(AT, "2026-11-08T12:30:00Z", ["2026-11-09T00:00:00Z"])).toBe(true);
    expect(clockSettles(AT, "2026-11-08T12:30:01Z", ["2026-11-09T00:00:00Z"])).toBe(false);
    expect(clockSettles(AT, "2026-11-08T12:30:00Z", ["2026-11-08T23:59:59Z"])).toBe(false);
    expect(clockSettles(AT, "nonsense", [])).toBe(false);
  });
});

describe("names the bank cuts short or joins up", () => {
  const match = (shop: string, bank: string, at = "2026-11-08T12:00:30Z") =>
    matchOrderToTxn(order({ merchant_name: shop }) as OrderLite, [txn({ merchant: bank, txn_at: at })])?.confidence;
  it("accepts a cut-off name within minutes", () => expect(match("Juniper Tales", "Juniper")).toBe("high"));
  it("accepts a joined name", () => expect(match("Oak and Rye Works", "Oakandryeworks")).toBe("high"));
  it("accepts a cut-off name the same day when the alert had no time", () => expect(match("Juniper Tales", "Juniper", "2026-11-08T06:30:00+00:00")).toBe("high"));
  it("does not accept it days later", () => expect(match("Juniper Tales", "Juniper", "2026-11-11T12:00:00Z")).not.toBe("high"));
  it("does not accept a short or middle fragment", () => {
    expect(match("Junip Tales", "Junip")).not.toBe("high");
    expect(match("The Juniper", "Juniperus Labs")).not.toBe("high");
  });
  it("leaves an unrelated shop for review even seconds apart", () => expect(match("Oak Rye", "Maple Co")).not.toBe("high"));
});

describe("a shop whose billing name is known", () => {
  const swiggy = (merchant: string, at: string) =>
    matchOrderToTxn(order({ source: "swiggy", merchant_name: "Juniper Kitchen" }) as OrderLite, [txn({ merchant, txn_at: at })]);
  it("is still proposed when a wallet paid around the same time", () => expect(swiggy("Paytm", "2026-11-08T11:00:00Z")?.confidence).toBe("medium"));
  it("is not proposed for a stranger's charge hours away", () => expect(swiggy("Paytm", "2026-11-08T09:00:00Z")).toBeNull());
  it("allows the whole day when the alert had no time", () => expect(swiggy("Paytm", "2026-11-08T06:30:00+00:00")?.confidence).toBe("medium"));
  it("never lends another shop's charge to an unknown shop days later", () => {
    const charged = (merchant: string) => matchOrderToTxn(order({ merchant_name: "Oak Tray" }) as OrderLite, [txn({ merchant, txn_at: "2026-11-10T12:00:00Z" })]);
    expect(charged("Uber")).toBeNull();
    expect(charged("Amazon")).toBeNull();
    expect(charged("Lifestyle99")?.confidence).toBe("medium");
  });
});

describe("company names behind a shop", () => {
  const match = (shop: string, bank: string) => matchOrderToTxn(order({ merchant_name: shop }) as OrderLite, [txn({ merchant: bank })])?.confidence;
  it.each([["IGP", "Intermesh Shopping"], ["IGP", "Igp Com Via Smartbuy"], ["IGP", "Www Igp"], ["homecentre Stores", "Landmark Online"], ["homecentre Stores", "Landma"], ["TATACLiQ Luxury", "Tata Unistore Limited"], ["TATACLiQ", "Tata Unisto"], ["The Whole Truth", "FITSHIT Health Solutio"]])("%s is billed as %s", (shop, bank) => expect(match(shop, bank)).toBe("high"));
  it("does not work the other way round", () => expect(match("Landmark Online", "Homecentre")).not.toBe("high"));
});

describe("names learned from KP's own confirmations", () => {
  const learned = learnedBillingNames([
    { shop: "Oak Tray", charge: "Lifestyle99" }, { shop: "Fern Cafe", charge: "Paytm" },
    { shop: "Payu", charge: "Rose Diner" }, { shop: "Fern Cafe", charge: "Eazydiner Gurgaon" },
  ]);
  it("recognises the same shop and bank name next time", () => {
    const o = order({ merchant_name: "OAK TRAY" }) as OrderLite, t = [txn({ merchant: "RAZ*Lifestyle99" })];
    expect(matchOrderToTxn(o, t)?.confidence).toBe("medium");
    expect(matchOrderToTxn({ ...o, billed_as: learnedFor(learned, "OAK TRAY") }, t)?.confidence).toBe("high");
  });
  it("learns nothing from a wallet, a gateway or a dining app", () => expect([...learned.keys()]).toEqual(["oaktray"]));
  it("still refuses a different amount", () => {
    expect(matchOrderToTxn({ ...order({ merchant_name: "Oak Tray" }), billed_as: ["lifestyle99"] } as OrderLite, [txn({ merchant: "Lifestyle99", amount_inr: 9999 })])).toBeNull();
  });
});

describe("shops with very short names", () => {
  const match = (shop: string, bank: string) => matchOrderToTxn(order({ merchant_name: shop }) as OrderLite, [txn({ merchant: bank })])?.confidence;
  it.each([["IGP", "Igp"], ["H&M", "H & M"], ["PVR", "PVR.in"]])("knows %s is %s", (shop, bank) => expect(match(shop, bank)).toBe("high"));
  it.each([["IGP", "Igpx"], ["Pay", "Pay"], ["", ""]])("does not stretch %j to %j", (shop, bank) => expect(match(shop, bank)).not.toBe("high"));
});

describe("two purchases after the same charge", () => {
  it("gives it to the shop the charge names", () => {
    const [a, b] = run([order({ id: "a", merchant_name: "Maple Co", order_at: "2026-11-08T09:00:00Z" }), order({ id: "b" })], [txn()]);
    expect(b).toMatchObject({ txn_id: "t", review_status: "confirmed" });
    expect(a.txn_id).toBeNull();
  });
  it("never picks by itself between two orders from that same shop", () => {
    const result = run([order({ id: "a", order_ref: "A-1001" }), order({ id: "b", order_ref: "B-1002", order_at: "2026-11-08T12:10:00Z" })], [txn()]);
    expect(result.filter(o => o.review_status === "confirmed")).toEqual([]);
  });
  it("is stable when run again", () => {
    const first = run([order({ id: "a", merchant_name: "Maple Co", order_at: "2026-11-08T09:00:00Z" }), order({ id: "b" })], [txn()]);
    expect(run(first, [txn()])).toEqual(first);
  });
});

describe("one Amazon checkout, several order numbers", () => {
  const row = (id: string, order_ref: string, total_amount: number) =>
    ({ id, source: "amazon" as const, kind: "order" as const, merchantKey: "amazon", order_ref, total_amount, order_at: AT, itemsCount: 1,
      txn_id: null, review_status: "unmatched", match_confidence: null, duplicate_of: null });
  it("recognises the same order number inside a joined list", () => {
    expect(findDuplicateOrders([row("mail", "404-1 + 404-2", 1500), row("csv", "404-2", 1500)]).size).toBe(1);
  });
  it("keeps different order numbers apart even for equal amounts", () => {
    expect(findDuplicateOrders([row("mail", "404-1 + 404-2", 1500), row("csv", "404-3", 1500)]).size).toBe(0);
  });
});

it("hides only the Amazon delivery mails that state no amount", () => {
  const mail = { source: "amazon", kind: "order", gmail_message_id: "mail-1" };
  expect(isObsoleteAmazonDeliveryOrder({ ...mail, total_amount: null })).toBe(true);
  expect(isObsoleteAmazonDeliveryOrder({ ...mail, total_amount: 0 })).toBe(true);
  expect(isObsoleteAmazonDeliveryOrder({ ...mail, total_amount: 1500 })).toBe(false);
});

it("the live order sync saves iShop vouchers and never keeps their PINs", () => {
  const route = readFileSync(new URL("../app/api/gmail/orders/sync/route.ts", import.meta.url), "utf8");
  const saves = route.slice(route.indexOf("parseIshopVouchers("), route.indexOf('.from("vouchers")\n                    .upsert'));
  expect(saves).toContain("redactVoucherPins(ishopBody)");
});

it("an Amazon import clears only rows without an amount", () => {
  const route = readFileSync(new URL("../app/api/orders/import/route.ts", import.meta.url), "utf8");
  expect(route).toMatch(/eq\("source", "amazon"\)\.eq\("kind", "order"\)\.is\("total_amount", null\)/);
});
