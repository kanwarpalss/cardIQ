import { describe, expect, it } from "vitest";
import { planOrderWorkflow, type WorkflowOrder, type WorkflowVoucher } from "./order-workflow";
import type { TxnLite } from "./order-match";

// Synthetic fixtures only; no account identifiers or private receipts.
const order = (p: Partial<WorkflowOrder> = {}): WorkflowOrder => ({ id: "o", source: "generic", kind: "order", gmail_message_id: "mail:o", merchant_name: "Instamart", order_ref: "synthetic-1", total_amount: 873, card_paid_amount: null, voucher_paid_amount: null, voucher_brand_key: null, payment_evidence: null, order_at: "2026-11-08T12:20:00Z", items: [{ name: "Synthetic groceries" }], txn_id: null, review_status: "unmatched", match_confidence: null, duplicate_of: null, voucher_draws: [], ...p });
const txn = (p: Partial<TxnLite> = {}): TxnLite => ({ id: "t", merchant: "Swiggy", amount_inr: 873, txn_type: "debit", txn_at: "2026-11-08T12:00:00Z", ...p });
const voucher = (p: Partial<WorkflowVoucher> = {}): WorkflowVoucher => ({ id: "v", gmail_message_id: "mail:v", brand_key: "swiggy", face_value: 2000, purchased_at: "2026-11-01T00:00:00Z", txn_id: "funding", match_confidence: "high", ...p });
const run = (orders = [order()], txns = [txn()], vouchers: WorkflowVoucher[] = []) => planOrderWorkflow({ orders, txns, vouchers });

describe("shared order association workflow", () => {
  it("releases an old EazyDiner proposal on a bare gateway and does not recreate it", () => {
    const stale = order({ merchant_name: "EazyDiner", txn_id: "t", review_status: "pending", match_confidence: "medium" });
    const charges = [txn({ merchant: "PAYU" })];
    const result = run([stale], charges);
    expect(result.orders[0]).toMatchObject({ txn_id: null, match_confidence: null, review_status: "unmatched" });
    expect(run(result.orders, charges).orders).toEqual(result.orders);
  });
  it("links a named restaurant to the right platform charge and skips a same-amount gateway", () => {
    const receipt = order({ source: "eazydiner", merchant_name: "Juniper Kitchen", items: [] });
    const charges = [txn({ id: "gateway", merchant: "PAYU" }), txn({ merchant: "PAYU*EAZYDINER" })];
    const result = run([receipt], charges);
    expect(result.orders[0]).toMatchObject({ merchant_name: "Juniper Kitchen", txn_id: "t", review_status: "confirmed" });
    expect(run(result.orders, charges).orders).toEqual(result.orders);
  });
  it("keeps equally plausible restaurant receipts in review", () => {
    const first = order({ source: "district", merchant_name: "Juniper Kitchen", order_ref: "DINING-1", items: [] });
    const second = order({ source: "district", id: "other", merchant_name: "Elm Café", order_ref: "DINING-2", items: [] });
    const charges = [txn({ merchant: "District Dining" })];
    const result = run([first, second], charges);
    expect(result.orders.filter(row => row.txn_id)).toHaveLength(1);
    expect(result.orders.some(row => row.review_status === "confirmed")).toBe(false);
    expect(run(result.orders, charges).orders).toEqual(result.orders);
  });
  it("refund indexing ignores a retained zero card portion",()=>{
    expect(run([order({kind:"refund",total_amount:125,card_paid_amount:0})],[txn({amount_inr:125,txn_type:"credit"})]).orders[0].txn_id).toBe("t");
  });
  it("an explicit zero card portion does not index the full order total",()=>{
    expect(run([order({card_paid_amount:0})]).orders[0].txn_id).toBeNull();
  });
  it("successive splits cannot reuse the first split balance",()=>{
    const r=run([order({total_amount:1000}),order({id:"later",gmail_message_id:"mail:later",order_ref:"different",total_amount:1000,order_at:"2026-11-11T12:20:00Z"})],
      [txn({amount_inr:100}),txn({id:"later-charge",amount_inr:100,txn_at:"2026-11-11T12:00:00Z"})],[voucher({face_value:1000})]);
    expect(r.stats.splits).toBe(1);
    expect(r.orders[0].card_paid_amount).toBe(100);
    expect(r.orders[1].txn_id).toBeNull();
    expect(r.orders.flatMap(o=>o.voucher_draws??[]).reduce((sum,d)=>sum+d.amount,0)).toBe(1000);
  });
  it.each([[100.99,101.74,true],[100.01,99.26,true],[100,100.751,false],[Number.MAX_VALUE,Number.MAX_VALUE,true]])("amount indexing retains tolerance boundaries %s → %s",(total,charge,expected)=>{
    const r=run([order({total_amount:total})],[txn({amount_inr:charge})]);
    expect(!!r.orders[0].txn_id).toBe(expected);
  });
  it("amount indexing retains original order for equally close charge candidates",()=>{
    const r=run([order({total_amount:100})],[txn({id:"first",amount_inr:100.5}),txn({id:"second",amount_inr:99.5})]);
    expect(r.orders[0]).toMatchObject({txn_id:"first",review_status:"pending"});
  });
  it("a richer duplicate cannot take a manually assigned charge", () => {
    const manual = order({id:"manual",source:"razorpay",items:[],payment_evidence:"manual",card_paid_amount:873,voucher_paid_amount:0,txn_id:"t",review_status:"confirmed"});
    const r=run([manual,order({id:"richer",source:"swiggy",order_at:"2026-11-08T12:21:00Z"})]);
    expect(r.orders[0]).toEqual(manual);
    expect(r.orders[1].txn_id).toBeNull();
    expect(run(r.orders,[txn()],r.vouchers).orders).toEqual(r.orders);
  });
  it("legacy manual draws retain their chosen voucher even without per-draw tags", () => {
    const r=run([order({payment_evidence:"manual",card_paid_amount:0,voucher_paid_amount:873,voucher_draws:[{voucherId:"chosen",amount:873}]})],[],[voucher({id:"older"}),voucher({id:"chosen",purchased_at:"2026-11-02T00:00:00Z"})]);
    expect(r.orders[0].voucher_draws?.map(d=>({voucherId:d.voucherId,amount:d.amount}))).toEqual([{voucherId:"chosen",amount:873}]);
    expect(run(r.orders,[],r.vouchers).orders).toEqual(r.orders);
  });
  it("an inferred split cannot demote a manually linked gateway receipt", () => {
    const manual=order({id:"manual",source:"razorpay",items:[],total_amount:400,card_paid_amount:400,voucher_paid_amount:0,payment_evidence:"manual",txn_id:"t",review_status:"confirmed"});
    const r=run([manual,order({id:"richer",total_amount:1000})],[txn({amount_inr:400})],[voucher()]);
    expect(r.orders[0]).toEqual(manual);
    expect(r.orders[1].txn_id).toBeNull();
  });
  it("releases legacy links whose amount evidence contradicts the charge, retaining both records",()=>{
    const r=run([order({total_amount:99,txn_id:"t",review_status:"confirmed"})],[txn({amount_inr:2816})]);
    expect(r.orders[0]).toMatchObject({total_amount:99,txn_id:null,review_status:"unmatched"});
    expect(r.stats.invalidReleased).toBe(1);
  });
  it("preserves rejected manual allocations and reserves their voucher balance", () => {
    const rejected=order({review_status:"rejected",payment_evidence:"manual",card_paid_amount:0,voucher_paid_amount:873,voucher_draws:[{voucherId:"v",amount:873,evidence:"manual"}]});
    const r=run([rejected,order({id:"later",order_ref:"later",total_amount:500})],[],[voucher({face_value:1000})]);
    expect(r.orders[0]).toEqual(rejected);
    expect(r.orders[1].voucher_draws?.reduce((sum,d)=>sum+d.amount,0)).toBe(127);
  });
  it("does not rewrite a rejected legacy manual decision or match a full manual wallet payment", () => {
    const rejected=order({review_status:"rejected",payment_evidence:"manual",voucher_paid_amount:873});
    expect(run([rejected],[],[voucher()]).orders[0]).toEqual(rejected);
    expect(run([order({payment_evidence:"manual",voucher_paid_amount:873})]).orders[0].txn_id).toBeNull();
  });
  it("a full-wallet receipt with a legacy null card portion cannot claim a direct charge", () => {
    const r = run([order({voucher_paid_amount:873,payment_evidence:"email",txn_id:"t",review_status:"confirmed"})],[txn()],[voucher()]);
    expect(r.orders[0]).toMatchObject({card_paid_amount:0,txn_id:null});
    expect(r.orders[0].voucher_draws?.[0].amount).toBe(873);
  });
  it("distinct references within one minute remain separate purchases", () => {
    const r = run([order({ id: "a", order_ref: "ORDER-A" }), order({ id: "b", order_ref: "ORDER-B", order_at: "2026-11-08T12:21:00Z" })]);
    expect(r.orders.every(o => !o.duplicate_of)).toBe(true);
    expect(r.orders.every(o => o.review_status !== "confirmed")).toBe(true);
  });
  it("two distinct orders competing for a smaller charge never get an inferred card split", () => {
    const r = run([order({ id:"a",total_amount:1000,order_ref:"ORDER-A" }),order({id:"b",total_amount:1000,order_ref:"ORDER-B",order_at:"2026-11-08T12:30:00Z"})],[txn({amount_inr:400})],[voucher()]);
    expect(r.orders.every(o => !o.txn_id)).toBe(true);
  });
  it("a gateway cannot release a charge also reserved by a voucher purchase", () => {
    const r = run([order({ total_amount:1846,merchant_name:"Birkenstock" }),order({id:"gateway",source:"razorpay",txn_id:"t",total_amount:846,items:[],review_status:"confirmed"})], [txn({merchant:"GYFTR BIRKENSTOCK",amount_inr:846})],[voucher({txn_id:"t",brand_key:"luxe",face_value:1000})]);
    expect(r.orders[0].txn_id).toBeNull();
  });
  it("preserves a human allocation to its particular voucher and reserves it before guesses", () => {
    const r = run([order({ voucher_paid_amount:873,card_paid_amount:0,payment_evidence:"manual",voucher_draws:[{voucherId:"new",amount:873,evidence:"manual"}] })], [], [voucher({id:"old"}),voucher({id:"new",purchased_at:"2026-11-02T00:00:00Z"})]);
    expect(r.orders[0].voucher_draws?.map(d => d.voucherId)).toEqual(["new"]);
  });
  it("a receipt stating full direct-card payment never becomes a guessed voucher payment", () => {
    const r = run([order({card_paid_amount:873})], [], [voucher()]);
    expect(r.orders[0].voucher_draws).toEqual([]);
  });
  it("confirms the Instamart/Swiggy billing family and does not also draw a voucher", () => {
    const r = run([order()], [txn()], [voucher()]);
    expect(r.orders[0]).toMatchObject({ txn_id: "t", review_status: "confirmed", voucher_draws: [] });
  });
  it("rechecks an existing obvious pending match instead of leaving it queued forever", () => {
    const r = run([order({ txn_id: "t", review_status: "pending", match_confidence: "medium" })]);
    expect(r.stats.promoted).toBe(1); expect(r.orders[0].review_status).toBe("confirmed");
  });
  it("a same-price unrelated receipt does not keep a recognized abbreviated merchant in review", () => {
    const named = order({ id: "daily", merchant_name: "DailyObjects", txn_id: "t", review_status: "pending", match_confidence: "medium" });
    const other = order({ id: "other", merchant_name: "Juniper Home", order_at: "2026-11-08T13:20:00Z" });
    const result = run([named, other], [txn({ merchant: "Dailyob" })]);
    expect(result.orders[0]).toMatchObject({ txn_id: "t", review_status: "confirmed" });
    expect(result.orders[1].txn_id).toBeNull();
  });
  it("preserves a human rejection and a confirmed match", () => {
    const rejected = order({ review_status: "rejected" });
    expect(run([rejected], [txn()], [voucher()]).orders[0]).toEqual(rejected);
    const confirmed = order({ txn_id: "t", review_status: "confirmed", match_confidence: "medium" });
    expect(run([confirmed]).orders[0]).toEqual(confirmed);
  });
  it("two different purchases competing for one charge never become automatic on repeat runs", () => {
    const a = order({ id: "a", order_ref: "synthetic-A" });
    const b = order({ id: "b", order_ref: "synthetic-B", order_at: "2026-11-08T13:00:00Z" });
    const first = run([a, b]);
    expect(first.orders.filter(o => o.txn_id)).toHaveLength(1);
    expect(first.orders.some(o => o.review_status === "confirmed")).toBe(false);
    const second = run(first.orders);
    expect(second.orders).toEqual(first.orders);
  });
  it("does not promote against another same-amount charge just outside two hours", () => {
    const r = run([order({ txn_id: "t", review_status: "pending" })], [txn(), txn({ id: "other", txn_at: "2026-11-08T14:21:00Z" })]);
    expect(r.orders[0].review_status).toBe("pending");
  });
  it("never steals a voucher funding charge for an order", () => {
    expect(run([order()], [txn()], [voucher({ txn_id: "t" })]).orders[0].txn_id).toBeNull();
  });
  it("reserves a new Gyftr funding batch before ordinary amount/time matching", () => {
    const r = run([order()], [txn({ merchant: "GYFTR VIA SMARTBUY" })], [voucher({ face_value: 873, purchased_at: "2026-11-08T12:00:00Z", txn_id: null })]);
    expect(r.vouchers[0].txn_id).toBe("t"); expect(r.orders[0].txn_id).toBeNull();
  });
  it("uses Swiggy Money for Instamart but never Instamart-only vouchers for restaurant orders", () => {
    const a = run([order()], [], [voucher()]);
    expect(a.orders[0].voucher_draws?.[0]).toMatchObject({ amount: 873, evidence: "inferred_fifo" });
    expect(run([order({ source: "swiggy", merchant_name: "Synthetic restaurant" })], [], [voucher({ brand_key: "swiggyinstamart" })]).orders[0].voucher_draws).toEqual([]);
  });
  it.each(["amazon", "blinkit", "swiggy"] as const)("%s imports get likely voucher links but full card matches never do", source => {
    const o = order({ source, gmail_message_id: source === "amazon" ? "amazon-csv:synthetic" : "import:synthetic", merchant_name: source });
    expect(run([o], [], [voucher({ brand_key: source })]).orders[0].voucher_draws?.[0].evidence).toBe("inferred_fifo");
    expect(run([o], [txn({ merchant: source })], [voucher({ brand_key: source })]).orders[0].voucher_draws).toEqual([]);
  });
  it("the richest merchant receipt receives the gateway's charge before review", () => {
    const a = order({ id: "merchant", merchant_name: "Synthetic brand", order_at: "2026-11-08T12:02:00Z" });
    const b = order({ id: "gateway", source: "razorpay", items: [], txn_id: "t", review_status: "confirmed", match_confidence: "high", order_at: "2026-11-08T12:00:00Z" });
    const r = run([a, b]);
    expect(r.orders[0]).toMatchObject({ txn_id: "t", review_status: "pending" });
    expect(r.orders[1]).toMatchObject({ txn_id: null, duplicate_of: "merchant" });
  });
  it("a fuller receipt from the same shop keeps the confirmed link, but not when another order competes", () => {
    const fuller = order({ id: "merchant", merchant_name: "OakTrayForex", order_at: "2026-11-08T12:02:00Z" });
    const paid = order({ id: "gateway", source: "razorpay", merchant_name: "Oak Tray Forex Pvt. Ltd.", items: [], txn_id: "t", review_status: "confirmed", match_confidence: "high", order_at: "2026-11-08T12:00:00Z" });
    const charge = txn({ merchant: "Worlds" });
    const r = run([fuller, paid], [charge]);
    expect(r.orders[0]).toMatchObject({ txn_id: "t", review_status: "confirmed", match_confidence: "high" });
    expect(r.orders[1]).toMatchObject({ txn_id: null, duplicate_of: "merchant" });
    expect(run([fuller, { ...paid, match_confidence: null, review_status: "pending" }], [charge]).orders[0].review_status).toBe("pending");
    expect(run([fuller, { ...paid, merchant_name: "Juniper Tales" }], [charge]).orders[0].review_status).toBe("pending");
    const other = order({ id: "other", merchant_name: "OakTrayForex", order_ref: "synthetic-2", order_at: "2026-11-08T12:40:00Z" });
    expect(run([fuller, paid, other], [charge]).orders[0].review_status).toBe("pending");
    // A date-only alert: the payment receipt's own minute rules out the next day's status mail.
    const dateOnly = { ...charge, txn_at: "2026-11-08T06:30:00+00:00" };
    expect(run([fuller, paid, { ...other, order_at: "2026-11-09T05:00:00Z" }], [dateOnly]).orders[0].review_status).toBe("confirmed");
    expect(run([fuller, paid, other], [dateOnly]).orders[0].review_status).toBe("pending");
  });
  it("two equal charges minutes apart: the fuller receipt never takes the earlier one", () => {
    const first = order({ id: "first", source: "razorpay", merchant_name: "Vernost Tech", order_ref: "pay_a", items: [], txn_id: "t", review_status: "confirmed", match_confidence: "high", order_at: "2026-11-08T12:00:00Z" });
    const flight = order({ id: "flight", source: "traveledge", merchant_name: "Axis Travel Edge", order_at: "2026-11-08T12:04:50Z" });
    const charges = [txn({ merchant: "Vernost" }), txn({ id: "t2", merchant: "Vernost", txn_at: "2026-11-08T12:04:48Z" })];
    const r = run([first, flight], charges).orders;
    expect(r[0]).toMatchObject({ txn_id: "t", review_status: "confirmed", duplicate_of: null });
    expect(r[1]).toMatchObject({ txn_id: "t2", review_status: "pending" }); // right charge, but twins always ask
    expect(run([first, flight], charges.slice(0, 1)).orders[1]).toMatchObject({ txn_id: "t" });
  });
  it("a richer receipt cannot repurpose a charge the user approved", () => {
    const approved = order({ id: "gateway", source: "razorpay", items: [], txn_id: "t",
      review_status: "confirmed", match_confidence: "high", match_reviewed_at: "2026-11-09T00:00:00Z",
      order_at: "2026-11-08T12:00:00Z" });
    const richer = order({ id: "merchant", order_at: "2026-11-08T12:02:00Z" });
    const result = run([approved, richer]).orders;
    expect(result[0]).toEqual(approved);
    expect(result[1].txn_id).toBeNull();
  });
  it("does not merge a purchase and refund even when amount and timestamps agree", () => {
    const r = run([order(), order({ id: "refund", kind: "refund" })], [txn(), txn({ id: "credit", txn_type: "credit" })]);
    expect(r.orders.map(o => o.txn_id)).toEqual(["t", "credit"]);
    expect(r.orders.every(o => o.duplicate_of == null)).toBe(true);
  });
  it("retains a manual split, matching only its card portion", () => {
    const r = run([order({ total_amount: 1000, card_paid_amount: 127, voucher_paid_amount: 873, voucher_brand_key: "swiggy", payment_evidence: "manual" })], [txn({ amount_inr: 127 })], [voucher()]);
    expect(r.orders[0]).toMatchObject({ txn_id: "t", total_amount: 1000, payment_evidence: "manual" });
    expect(r.orders[0].voucher_draws?.[0]).toMatchObject({ amount: 873, evidence: "manual" });
  });
  it("does not infer a split from balance that receipt evidence has already spent", () => {
    const r = run([order({ id: "evidence", total_amount: 2000, voucher_paid_amount: 2000, payment_evidence: "email", order_at: "2026-11-09T00:00:00Z" }), order({ total_amount: 1000 })], [txn({ amount_inr: 100 })], [voucher()]);
    expect(r.orders[1].txn_id).toBeNull();
  });
  it("does not infer a split from a future voucher or a fifty-paise shortage", () => {
    for (const v of [voucher({ purchased_at: "2026-11-09T00:00:00Z" }), voucher({ face_value: 899.5 })]) {
      expect(run([order({ total_amount: 1000 })], [txn({ amount_inr: 100 })], [v]).orders[0].txn_id).toBeNull();
    }
  });
  it("the second mail about a refund gives back the credit of another refund", () => {
    const refund = (p: Partial<WorkflowOrder>) => order({ kind: "refund", source: "razorpay", merchant_name: "Juniper Club", total_amount: 350, ...p });
    const credit = (p: Partial<TxnLite>) => txn({ merchant: "Juniper Club", amount_inr: 350, txn_type: "credit", ...p });
    const result = run([
      refund({ id: "a", gmail_message_id: "mail:a", order_ref: "rfnd_one", txn_id: "first", review_status: "confirmed", match_confidence: "high" }),
      refund({ id: "b", gmail_message_id: "mail:b", order_ref: "rfnd_one", txn_id: "second", review_status: "confirmed", match_confidence: "high", order_at: "2026-11-11T12:00:00Z" }),
      refund({ id: "c", gmail_message_id: "mail:c", order_ref: "rfnd_two", order_at: "2026-11-11T13:00:00Z" }),
    ], [credit({ id: "first" }), credit({ id: "second", txn_at: "2026-11-11T12:30:00Z" })]);
    expect(result.orders.find(o => o.id === "a")).toMatchObject({ txn_id: "first", duplicate_of: null });
    expect(result.orders.find(o => o.id === "b")).toMatchObject({ txn_id: null, duplicate_of: "a" });
    expect(result.orders.find(o => o.id === "c")).toMatchObject({ txn_id: "second", duplicate_of: null });
  });
  it("a cashback the bank takes back never pays for an order, and an old link to one is undone", () => {
    const line = txn({ merchant: "1% Swiggy CashBack_Reversal", amount_inr: 2 });
    expect(run([order()], [line], [voucher()]).orders[0]).toMatchObject({ txn_id: null, card_paid_amount: null });

    const stale = order({ txn_id: "t", review_status: "confirmed", match_confidence: "high", card_paid_amount: 2, voucher_paid_amount: 871, payment_evidence: "inferred_split" });
    const fixed = run([stale], [line, txn({ id: "real" })], [voucher()]);
    expect(fixed.stats.invalidReleased).toBe(1);
    expect(fixed.orders[0]).toMatchObject({ txn_id: "real", card_paid_amount: null, voucher_paid_amount: null, payment_evidence: null });
  });
  it("an order paid on an Instamart or Swiggy charge keeps its link whichever name the charge carries", () => {
    for (const merchant of ["Instamart", "Swiggy"]) {
      expect(run([order({ source: "swiggy", merchant_name: "Juniper Kitchen" })], [txn({ merchant })]).orders[0].txn_id).toBe("t");
      expect(run([order()], [txn({ merchant })]).orders[0]).toMatchObject({ txn_id: "t", review_status: "confirmed" });
    }
  });
  it("is deterministic and idempotent across split and FIFO reconciliation", () => {
    const input = [order({ total_amount: 1000 }), order({ id: "later", order_ref: "synthetic-later", total_amount: 400, order_at: "2026-11-09T12:00:00Z" })];
    const r = run(input, [txn({ amount_inr: 100 })], [voucher()]);
    expect(run(r.orders, [txn({ amount_inr: 100 })], r.vouchers).orders).toEqual(r.orders);
    expect(run([...input].reverse(), [txn({ amount_inr: 100 })], [voucher()]).orders.sort((a,b) => a.id.localeCompare(b.id))).toEqual([...r.orders].sort((a,b) => a.id.localeCompare(b.id)));
  });
});
