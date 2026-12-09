import { it, expect } from "vitest";
import { parseIshopVouchers, readPurchasedVouchers, redactVoucherPins } from "./vouchers";

const row = (code: string, amount: number, date: string) => `Voucher Code: ${code} Pin: 123456 Denomination: ${amount}.0 Date of Expiry: ${date} Click here `;
const body = "SHOPPING VOUCHER(S) PURCHASED Item Name Voucher Details E-Voucher T&Cs Amazon Fresh E-Voucher INR 1000 " +
  ["CODE001", "CODE002", "CODE003", "CODE004", "CODE005"].map((c) => row(c, 1000, "07 Dec 2027")).join("") +
  "District E-Voucher INR 5000 " + row("DISTRICT1", 5000, "06 Dec 2027") +
  "Uber E-Voucher INR 1000 " + ["UBER001", "UBER002", "UBER003", "UBER004", "UBER005"].map((c) => row(c, 1000, "06 Dec 2027")).join("");

it("reads every code beneath shared iShop brand headings, with per-code dates and no PIN", () => {
  const vouchers = parseIshopVouchers("iShop <donotreply@ishoprewards.com>", body);
  expect(vouchers).toHaveLength(11);
  expect(vouchers.reduce((s, v) => s + v.faceValue, 0)).toBe(15000);
  expect(vouchers.map((v) => v.brand)).toEqual([...Array(5).fill("Amazon Fresh"), "District", ...Array(5).fill("Uber")]);
  expect(vouchers[0].validTill).toBe("2027-12-07"); expect(vouchers[5].validTill).toBe("2027-12-06");
  expect(JSON.stringify(vouchers)).not.toContain("123456");
});
it("refuses spoofed senders and marketing that promises a voucher", () => {
  expect(parseIshopVouchers("donotreply@ishoprewards.com.bad.test", body)).toEqual([]);
  expect(parseIshopVouchers("donotreply@ishoprewards.com", "Earn a ₹5000 shopping voucher today")).toEqual([]);
});
it("deduplicates identical codes and refuses contradictory issuance", () => {
  const t = "SHOPPING VOUCHER(S) PURCHASED E-Voucher T&Cs Uber E-Voucher INR 1000 ";
  expect(parseIshopVouchers("a@ishoprewards.com", t + row("UBER001", 1000, "06 Dec 2027").repeat(2))).toHaveLength(1);
  expect(() => parseIshopVouchers("a@ishoprewards.com", t + row("UBER001", 1000, "06 Dec 2027") + row("UBER001", 1000, "07 Dec 2027"))).toThrow(/Conflicting/);
});
it("an impossible Gyftr expiry cannot enter the ledger", () => {
  expect(() => readPurchasedVouchers("gifts@gyftr.com", "", "Please find your instant voucher details. Myntra E-Gift Card Code ABCDEF1 Value 750 PIN 123456 Valid Till 31 Feb 2027")).toThrow(/impossible/);
});
it("an explicitly impossible iShop expiry is an error rather than silently unknown", () => {
  expect(() => parseIshopVouchers("mail@ishoprewards.com", "SHOPPING VOUCHER(S) PURCHASED E-Voucher T&Cs Myntra E-Voucher INR 750 " + row("EXAMPLE1", 750, "31 Feb 2027"))).toThrow(/expiry/i);
});
it("keeps preceding redemption instructions out of the next iShop brand", () => {
  const text = "SHOPPING VOUCHER(S) PURCHASED E-Voucher T&Cs Amazon Shopping E-Voucher INR 10000 " + row("FIRST01", 10000, "23 Mar 2027") +
    "Add voucher to your Amazon account Click here Click here Amazon Shopping E-Voucher INR 2000 " + row("SECOND1", 2000, "23 Mar 2027");
  expect(parseIshopVouchers("a@ishoprewards.com", text).map((v) => v.brand)).toEqual(["Amazon Shopping", "Amazon Shopping"]);
});
it("redacts PINs before archiving but preserves the stable voucher code", () => {
  expect(redactVoucherPins("Voucher Code: UBER001 Pin: 123456 Denomination: 1000")).toBe("Voucher Code: UBER001 Pin: [redacted] Denomination: 1000");
});
