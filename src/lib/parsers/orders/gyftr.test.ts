// Tests for the Gyftr voucher parser. The wording is from a real 2026-06-22 email;
// the codes and PINs are made up;
// the money (face value) + the multi-voucher loop are the footguns, so each has
// a case that would fail a naive single-shot parser.

import { describe, it, expect } from "vitest";
import { parseGyftrVouchers, isGyftrSender } from "./gyftr";

// The email body as extractBody yields it (HTML → whitespace-collapsed).
const REAL_BODY =
  "Dear Customer, Congratulations! Thank you for buying Gift Voucher from Gyftr " +
  "via HDFC Bank PayZapp Shop e-Vouchers. Please find your instant voucher details. " +
  "Amazon Fresh Amazon Fresh E-Gift Card Code FVM0A00B00001 Value 2000 " +
  "PIN 6010000000000001 Valid Till 21 Jun 2027 , For Important Instructions, " +
  "Redemption steps & T&C Click Here For any help regarding your Instant Voucher " +
  "Click Here or Call: 18001033313 Warm Regards, Team Instant Vouchers";

const REAL_SUBJECT =
  "Confidential - Your Gift Voucher details from GyFTR via HDFC Bank PayZapp Shop e-Vouchers";

describe("isGyftrSender", () => {
  it("matches the real Gyftr sender, domain-anchored", () => {
    expect(isGyftrSender("GyFTR <gifts@gyftr.com>")).toBe(true);
    expect(isGyftrSender("gifts@gyftr.com")).toBe(true);
  });
  it("does not match a look-alike domain", () => {
    expect(isGyftrSender("phish <gifts@gyftr.com.evil.example>")).toBe(false);
    expect(isGyftrSender("Amazon <no-reply@amazon.in>")).toBe(false);
  });
});

describe("parseGyftrVouchers — the real email", () => {
  const vouchers = parseGyftrVouchers(REAL_SUBJECT, REAL_BODY, "");

  it("extracts exactly one voucher", () => {
    expect(vouchers).toHaveLength(1);
  });
  it("reads the brand, de-doubling Gyftr's repeated name", () => {
    expect(vouchers[0].brand).toBe("Amazon Fresh");
  });
  it("reads the FACE value (spendable balance), not a discounted price", () => {
    expect(vouchers[0].faceValue).toBe(2000);
  });
  it("captures the gift-card code as the voucher id", () => {
    expect(vouchers[0].code).toBe("FVM0A00B00001");
  });
  it("parses Valid Till to an ISO date", () => {
    expect(vouchers[0].validTill).toBe("2027-06-21");
  });
  it("never captures the PIN (a live secret with no analytical value)", () => {
    expect(JSON.stringify(vouchers[0])).not.toContain("6010000000000001");
  });
});

describe("parseGyftrVouchers — edge cases", () => {
  it("returns [] for a non-voucher Gyftr email (expiry reminder / marketing)", () => {
    expect(parseGyftrVouchers("Your voucher expires soon", "Dear Customer, your voucher is expiring. Redeem now.", "")).toEqual([]);
  });

  it("handles multiple vouchers in one email (bulk buy), each with its own brand + value", () => {
    const body =
      "Please find your instant voucher details. " +
      "Amazon Fresh Amazon Fresh E-Gift Card Code AAA111BBB222 Value 2000 PIN 111 Valid Till 21 Jun 2027 " +
      "Swiggy Swiggy E-Gift Card Code CCC333DDD444 Value 500 PIN 222 Valid Till 30 Dec 2026";
    const vouchers = parseGyftrVouchers("", body, "");
    expect(vouchers).toHaveLength(2);
    expect(vouchers[0]).toMatchObject({ brand: "Amazon Fresh", faceValue: 2000, code: "AAA111BBB222" });
    expect(vouchers[1]).toMatchObject({ brand: "Swiggy", faceValue: 500, code: "CCC333DDD444" });
    // The second voucher's PIN must not bleed into the first voucher's fields.
    expect(vouchers[0].faceValue).not.toBe(500);
  });

  it("strips real bulk-email redemption chrome from every following brand", () => {
    const body =
      "Please find your instant voucher details. " +
      "Zomato Gift Card E-Gift Card Code ZOM111222 Value 2000 PIN 111 Valid Till 31 May 2027, " +
      "For Important Instructions, Redemption steps & T&C Click Here " +
      "Swiggy Money Voucher E-Gift Card Code SWG111222 Value 2000 PIN 222 Valid Till 05 Dec 2026, " +
      "To Redeem your Gift Voucher: Click Here. For Important Instructions, Redemption steps & T&C Click Here " +
      "BigBasket E-Gift Card Code BIG111222 Value 1000 PIN 333 Valid Till 04 Jun 2027";
    expect(parseGyftrVouchers("", body, "").map((v) => v.brand)).toEqual([
      "Zomato Gift Card", "Swiggy Money Voucher", "BigBasket",
    ]);
  });

  it("supports the HP Pay subject/body format without storing its PIN", () => {
    const subject = "Dear Customer - here is your HP Pay INR 5000 gift voucher from null";
    const body = "Please find the details of your instant voucher enclosed below: Voucher Code: HPVG230000000002 Face Value: 5000.00 Valid Till: 12 Jan 2027";
    expect(parseGyftrVouchers(subject, body, "")).toEqual([{
      brand: "HP Pay", faceValue: 5000, code: "HPVG230000000002", validTill: "2027-01-12",
    }]);
  });

  it("parses legacy SmartBuy table rows", () => {
    const body = "Thank you for buying Amazon Gift Code from Gyftr via HDFC Bank SmartBuy. " +
      "QR Code E-Gift Card Code Face Value GCID Expiry Date JG6X-A00AA0-00AA 500.00 123456789 15 Feb 2023 For any help";
    expect(parseGyftrVouchers("Confidential - Your Gift Voucher details", body, "")).toEqual([{
      brand: "Amazon", faceValue: 500, code: "JG6X-A00AA0-00AA", validTill: "2023-02-15",
    }]);
  });

  it("parses every row in a Reward Multiplier bulk table", () => {
    const subject = "Your Swiggy Money Voucher Gift Voucher worth INR 2000 from Reward Multiplier";
    const body = "QR Code E-Gift Card Code Face Value PIN Date " +
      "VOGRAAAAA0000001 2000.00 810001 16 Mar 2025 " +
      "VOGRAAAAA0000002 2000.00 960002 16 Mar 2025 How to Redeem: Click here";
    expect(parseGyftrVouchers(subject, body, "")).toEqual([
      { brand: "Swiggy Money Voucher", faceValue: 2000, code: "VOGRAAAAA0000001", validTill: "2025-03-16" },
      { brand: "Swiggy Money Voucher", faceValue: 2000, code: "VOGRAAAAA0000002", validTill: "2025-03-16" },
    ]);
  });

  it("falls back to the HTML part when the plain text has no voucher block", () => {
    const html =
      "<div>Flipkart Flipkart</div><span>E-Gift Card Code ZZZ999YYY888</span><b>Value 1500</b>";
    const vouchers = parseGyftrVouchers("", "unrelated plain text", html);
    expect(vouchers).toEqual([{ brand: "Flipkart", faceValue: 1500, code: "ZZZ999YYY888" }]);
  });

  it("skips a voucher block with no parseable face value rather than storing junk", () => {
    const body = "Nykaa Nykaa E-Gift Card Code NYK123456789 Valid Till 01 Jan 2028";
    expect(parseGyftrVouchers("", body, "")).toEqual([]);
  });
});
