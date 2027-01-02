// Reading amounts out of offer wording, and picking a restaurant's headline offer.
// Pure: every platform reader and the refresh job share these.

import type { OfferType, ScrapedOffer } from "./types";

/** One line of platform text: no line breaks, single spaces, no stray edges. */
export function cleanText(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/\\n|\n|\r|\t/g, " ").replace(/\s+/g, " ").trim();
}

/** "₹1,000" or "Rs. 2,500" → 1000 / 2500. */
function rupees(raw: string): number | undefined {
  const n = Number(raw.replace(/,/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.round(n) : undefined;
}

const RUPEE = String.raw`(?:₹|rs\.?|inr)\s?`;
const AMOUNT = String.raw`(\d{1,3}(?:,\d{2,3})+|\d+)`;

/** The first percentage in the text, when it is a real share (1–100). */
export function pctIn(text: string): number | undefined {
  const m = text.match(/(\d{1,3})\s?%/);
  if (!m) return undefined;
  const n = Number(m[1]);
  return n >= 1 && n <= 100 ? n : undefined;
}

/** The smallest bill an offer needs, from wording such as "on ₹3000 or more" or "minimum bill of ₹1,499". */
export function minBillIn(text: string): number | undefined {
  const patterns = [
    new RegExp(`${RUPEE}${AMOUNT}\\s*(?:or more|and above|\\+)`, "i"),
    new RegExp(`\\b(?:minimum|min\\.?)\\b[^₹\\d]{0,40}${RUPEE}${AMOUNT}`, "i"),
    new RegExp(`(?:above|over)\\s+${RUPEE}${AMOUNT}`, "i"),
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) return rupees(m[1]);
  }
  return undefined;
}

/** The cap on a percentage offer, from "up to ₹1,500" or "upto ₹500". */
export function maxDiscountIn(text: string): number | undefined {
  const m = text.match(new RegExp(`up\\s?to\\s+${RUPEE}${AMOUNT}`, "i"));
  return m ? rupees(m[1]) : undefined;
}

/** "₹2300 for two" or "₹1,200 for two (approx)" → 2300 / 1200. */
export function priceForTwoIn(raw: unknown): number | null {
  const text = cleanText(raw);
  const m = text.match(new RegExp(`${RUPEE}${AMOUNT}`, "i"));
  return m ? rupees(m[1]) ?? null : null;
}

const BANK_WORDS = /\b(bank|credit cards?|debit cards?|card ?holders?|hdfc|icici|axis|sbi|kotak|hsbc|rbl|indusind|yes bank|amex|american express|idfc|au bank|pnb|federal|onecard|visa|mastercard|rupay|diners)\b/i;

/** True when wording limits the offer to a bank's cards. */
export function mentionsBank(text: string): boolean {
  return BANK_WORDS.test(text);
}

/** Fills the numbers an offer's own words state. Headline first, then terms. */
export function withAmounts(offer: ScrapedOffer): ScrapedOffer {
  const both = `${offer.headline} ${offer.terms ?? ""}`;
  return {
    ...offer,
    discount_pct: offer.discount_pct ?? pctIn(offer.headline),
    min_bill: offer.min_bill ?? minBillIn(both),
    max_discount: offer.max_discount ?? maxDiscountIn(both),
  };
}

/** Same offer said twice on one page counts once. */
export function uniqueOffers(offers: ScrapedOffer[]): ScrapedOffer[] {
  const seen = new Set<string>();
  return offers.filter((o) => {
    const key = `${o.offer_type}|${o.headline.toLowerCase()}|${(o.terms ?? "").toLowerCase()}`;
    if (!o.headline || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Offers open to anyone who books or pays through the platform. A bank-card
// offer or a first-time wallet cashback would make a restaurant look better
// than it is for most people, so neither sets the headline.
const OPEN: ReadonlySet<OfferType> = new Set([
  "prebook_pct", "prebook_item", "platform_discount", "addon_coupon", "payeazy", "restaurant_discount", "buffet",
]);

export function isOpenOffer(offer: ScrapedOffer): boolean {
  return OPEN.has(offer.offer_type);
}

/**
 * The offer a restaurant leads with: the biggest percentage anyone can get,
 * else the first open offer with no percentage (a flat ₹ off or a free item).
 */
export function headlineOffer(offers: ScrapedOffer[]): { pct: number | null; headline: string | null } {
  const open = offers.filter(isOpenOffer);
  const withPct = open.filter((o) => o.discount_pct != null).sort((a, b) => (b.discount_pct ?? 0) - (a.discount_pct ?? 0));
  if (withPct[0]) return { pct: withPct[0].discount_pct ?? null, headline: withPct[0].headline };
  return { pct: null, headline: open[0]?.headline ?? null };
}
