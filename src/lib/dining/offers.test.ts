import { describe, expect, it } from "vitest";
import { cleanText, headlineOffer, maxDiscountIn, mentionsBank, minBillIn, pctIn, priceForTwoIn, uniqueOffers, withAmounts } from "./offers";
import type { ScrapedOffer } from "./types";

describe("pctIn", () => {
  it("reads the first real percentage", () => {
    expect(pctIn("FLAT 10% OFF")).toBe(10);
    expect(pctIn("Up to 50 % off, then 10% more")).toBe(50);
  });
  it("ignores shares that are not discounts", () => {
    expect(pctIn("0% interest")).toBeUndefined();
    expect(pctIn("150% value")).toBeUndefined();
    expect(pctIn("Flat ₹250 OFF")).toBeUndefined();
  });
});

describe("minBillIn", () => {
  it.each([
    ["Valid on final payable amount of ₹3000 or more", 3000],
    ["Avail on final payable amount of ₹99 or more", 99],
    ["Offer valid on your first dining transaction with a minimum payable amount of ₹1000 or more", 1000],
    ["Applicable on a minimum dining bill of ₹1,499.", 1499],
    ["Min. bill Rs. 2,500", 2500],
    ["On bills above ₹1,20,000", 120000],
  ])("%s → %i", (text, want) => {
    expect(minBillIn(text)).toBe(want);
  });
  it("finds nothing when no bill is stated", () => {
    expect(minBillIn("No min. bill value")).toBeUndefined();
    expect(minBillIn("Flat 20% off on Total Bill")).toBeUndefined();
  });
});

describe("maxDiscountIn", () => {
  it("reads the cap, with or without a space in 'up to'", () => {
    expect(maxDiscountIn("30% OFF for up to ₹1,000 on Premier Credit Cards")).toBe(1000);
    expect(maxDiscountIn("20% Off upto ₹500")).toBe(500);
    expect(maxDiscountIn("Flat ₹400 OFF")).toBeUndefined();
  });
});

describe("priceForTwoIn", () => {
  it("reads rupees for two, with Indian commas", () => {
    expect(priceForTwoIn("₹2300 for two")).toBe(2300);
    expect(priceForTwoIn("₹1,200 for two (approx)")).toBe(1200);
  });
  it("is null for anything without an amount", () => {
    expect(priceForTwoIn("for two")).toBeNull();
    expect(priceForTwoIn(undefined)).toBeNull();
    expect(priceForTwoIn("₹0 for two")).toBeNull();
  });
});

describe("cleanText", () => {
  it("joins broken lines, including escaped ones", () => {
    expect(cleanText("FLAT \n10% OFF ")).toBe("FLAT 10% OFF");
    expect(cleanText("FLAT \\n10% OFF")).toBe("FLAT 10% OFF");
    expect(cleanText(42)).toBe("");
  });
});

describe("mentionsBank", () => {
  it("knows bank and card wording", () => {
    expect(mentionsBank("10% OFF using RBL Bank NOVA Credit Card")).toBe(true);
    expect(mentionsBank("30% OFF up to ₹1,500 on HSBC Prive Credit Cards")).toBe(true);
    expect(mentionsBank("Flat 20% off on Total Bill")).toBe(false);
  });
});

const offer = (o: Partial<ScrapedOffer>): ScrapedOffer => ({ offer_type: "prebook_pct", booking_type: "prebook", headline: "x", ...o });

describe("headlineOffer", () => {
  it("leads with the biggest offer anyone can get, not a bank card's", () => {
    const best = headlineOffer([
      offer({ headline: "FLAT 10% OFF", discount_pct: 10 }),
      offer({ offer_type: "bank_card", headline: "30% OFF on Premier Credit Cards", discount_pct: 30 }),
      offer({ offer_type: "addon_cashback", headline: "50% cashback for new users", discount_pct: 50 }),
      offer({ offer_type: "platform_discount", headline: "Flat 15% off", discount_pct: 15 }),
    ]);
    expect(best).toEqual({ pct: 15, headline: "Flat 15% off" });
  });
  it("falls back to an open offer with no percentage", () => {
    expect(headlineOffer([offer({ offer_type: "platform_discount", headline: "Flat ₹250 OFF" })])).toEqual({ pct: null, headline: "Flat ₹250 OFF" });
  });
  it("is empty when only card offers exist", () => {
    expect(headlineOffer([offer({ offer_type: "bank_card", headline: "10% off on HDFC", discount_pct: 10 })])).toEqual({ pct: null, headline: null });
  });
});

describe("withAmounts and uniqueOffers", () => {
  it("fills numbers from the headline and the terms", () => {
    expect(withAmounts(offer({ headline: "30% OFF for up to ₹1,000", terms: "Valid on final payable amount of ₹3000 or more" })))
      .toMatchObject({ discount_pct: 30, max_discount: 1000, min_bill: 3000 });
  });
  it("keeps the same headline when its terms differ, and drops exact repeats", () => {
    const a = offer({ headline: "Flat 15% off", terms: "Mon-Sun" });
    const b = offer({ headline: "flat 15% OFF", terms: "mon-sun" });
    const c = offer({ headline: "Flat 15% off", terms: "Fri-Sun" });
    expect(uniqueOffers([a, b, c, offer({ headline: "" })])).toEqual([a, c]);
  });
});
