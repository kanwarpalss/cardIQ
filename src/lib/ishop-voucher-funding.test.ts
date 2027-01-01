// iShop vouchers must reach the iShop charge that paid for them. Made-up data.
import { describe, expect, it } from "vitest";
import { planOrderWorkflow, type WorkflowVoucher } from "./order-workflow";
import type { TxnLite } from "./order-match";
import { chargeIssuer } from "./voucher-match";
import { parseIshopVouchers } from "./rewards/vouchers";
import type { PortalBooking } from "./voucher-limits/limits";

const SUBJECT = "Your Shopping Voucher Booking with iShop is Successful - Order Reference Number ISIEXAMPLE1";
const txn = (p: Partial<TxnLite> = {}): TxnLite => ({ id: "ishop-charge", merchant: "iShop", amount_inr: 3000, txn_type: "debit", txn_at: "2026-11-08T18:04:01Z", gmail_message_id: "alert", ...p });
const voucher = (p: Partial<WorkflowVoucher> = {}): WorkflowVoucher => ({ id: "v1", gmail_message_id: "mail", code: "MADEUP1", brand_key: "uber", face_value: 1000, purchased_at: "2026-11-08T18:04:53Z", txn_id: null, match_confidence: null, raw_subject: SUBJECT, funding_source: "card", ...p });
const booking = (p: Partial<PortalBooking> = {}): PortalBooking => ({ id: "mail", ref: "ISIEXAMPLE1", what: "shopping voucher booking", ordered_at: "2026-11-08T18:03:20Z", amount: 3000, ...p });
const two = [voucher(), voucher({ id: "v2", code: "MADEUP2", brand_key: "blinkit", face_value: 2000 })];
const funding = (vouchers: WorkflowVoucher[], txns: TxnLite[], bookings = [booking()]) =>
  planOrderWorkflow({ orders: [], vouchers, txns, bookings }).vouchers.map(v => v.txn_id);

describe("iShop voucher funding", () => {
  it.each(["iShop", "I Shop", "I SHOP HTTPS://ISHOP", "REWARD 360", "ICICI Reward Points"])("links every voucher in the email to a charge named %s", merchant => {
    expect(funding(two, [txn({ merchant })])).toEqual(["ishop-charge", "ishop-charge"]);
  });
  it("uses the order time, so codes that arrive days later still link", () => {
    expect(funding(two.map(v => ({ ...v, purchased_at: "2026-11-12T09:00:00Z" })), [txn()])).toEqual(["ishop-charge", "ishop-charge"]);
  });
  it("refuses an amount one paisa away, a charge over an hour later, and a refund", () => {
    expect(funding(two, [txn({ amount_inr: 3000.01 })])).toEqual([null, null]);
    expect(funding(two, [txn({ txn_at: "2026-11-08T19:03:21Z" })])).toEqual([null, null]);
    expect(funding(two, [txn({ txn_type: "credit" })])).toEqual([null, null]);
  });
  it("links nothing when the booking email could not be read", () => {
    expect(funding(two, [txn()], [])).toEqual([null, null]);
  });
  it("moves a voucher off the other shop's charge onto its own", () => {
    const wrong = two.map(v => ({ ...v, txn_id: "gyftr-charge", match_confidence: "high" as const }));
    expect(funding(wrong, [txn(), txn({ id: "gyftr-charge", merchant: "GYFTR VIA SMARTBUY" })])).toEqual(["ishop-charge", "ishop-charge"]);
  });
  it("keeps a link to a charge whose name says nothing about either shop", () => {
    const kept = two.map(v => ({ ...v, txn_id: "renamed" }));
    expect(funding(kept, [txn({ id: "renamed", merchant: "Gift cards" }), txn()])).toEqual(["renamed", "renamed"]);
  });
  it("never lets a Gyftr email claim an iShop charge, or the reverse", () => {
    const gyftr = voucher({ face_value: 3000, raw_subject: "Confidential - Your Gift Voucher details from GyFTR" });
    expect(funding([gyftr], [txn()])).toEqual([null]);
    expect(funding(two, [txn({ merchant: "GYFTR VIA SMARTBUY" })])).toEqual([null, null]);
  });
  it("does not mistake an airport shop for iShop", () => {
    expect(chargeIssuer("Ishopchangi-Ec")).toBeNull();
    expect(chargeIssuer("MULTI SHOP")).toBeNull();
  });
});

describe("iShop voucher headings", () => {
  const mail = (rows: string) => `SHOPPING VOUCHER(S) PURCHASED Description Voucher Details E-Voucher T&Cs ${rows} Terms and Conditions`;
  it("reads the heading iShop itself misspells", () => {
    expect(parseIshopVouchers("donotreply@ishoprewards.com", mail("Blinkit E-Vouicher INR 1000 Voucher Code: MADEUP01 Pin: 123456 Denomination: 1000.0 Date of Expiry: 05 Mar 2027 Click here")))
      .toEqual([{ brand: "Blinkit", code: "MADEUP01", faceValue: 1000, validTill: "2027-03-05" }]);
  });
  it.each(["Voucher Code: MADEUP02 Pin: 123456", "Gift Card Code: MADE-UPCODE-0002 Reference ID: 1234567890"])("reads an Amazon Pay eGift Card (%s)", code => {
    const [v] = parseIshopVouchers("donotreply@ishoprewards.com", mail(`Amazon Pay eGift Card INR 2000 ${code} Denomination: 2000.0 Date of Expiry: 13 Jan 2027 Click here`));
    expect(v).toMatchObject({ brand: "Amazon Pay", faceValue: 2000, validTill: "2027-01-13" });
  });
});
