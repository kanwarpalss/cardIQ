// How many bonus points each card pays on vouchers, and where it stops.
//
// Banks publish almost none of this in one readable place, so every spec names
// its sources and the day they were checked, and `rules` says which parts are
// only reported by card guides. Where a rule could be checked against KP's own
// statements it was (HDFC: calendar month by purchase date, bonus-only
// counting, whole steps of ₹150, flights inside the same overall limit).
//
// When a bank changes a limit, ADD a period; never edit an old one, or past
// months would be judged by rules that didn't apply yet.

import type { Source } from "../transfer-partners/cards";

export type PurchaseKind = "voucher" | "flight" | "hotel" | "bus" | "train" | "shopping" | "other";

/** First match wins. `times` is the headline multiple, so 5 means "5X". */
export type EarnRule = { match: RegExp; kind: PurchaseKind; label: string; times: number; note?: string };

/** Limits from the first of `from` (YYYY-MM) until the next period starts. */
export type LimitPeriod = { from: string; voucherCap?: number; totalCap: number; dailyCap?: number };

export type NoBonusBrands = { from: string; match: RegExp; names: string };

export type VoucherLimitSpec = {
  product_key: string;
  /** What to buy, and where, to earn the bonus. */
  shop: string;
  /** Vouchers sold there that earn no bonus, named beside the room left. */
  except: string;
  /** Short name for everything that shares the overall limit. */
  portal: string;
  /** Points are paid per whole step of this many rupees. */
  unit: number;
  /** Ordinary points per step, before any bonus. */
  base: number;
  /** Headline multiple for a voucher bought today. */
  voucherTimes: number;
  /** Words in the bank's charge text that mean "bought through the portal". */
  words: string[];
  /** The bank's text never says what was bought, so ask the iShop emails. */
  ishopEmails?: true;
  earns: EarnRule[];
  /** Voucher brands that earn no bonus. Each list holds from its day until the next; add a list, never edit an old one. */
  noBonusBrands?: NoBonusBrands[];
  periods: LimitPeriod[];
  rules: string[];
  sources: Source[];
  checked_on: string;
};

const INFINIA: VoucherLimitSpec = {
  product_key: "hdfc_infinia",
  shop: "Gyftr vouchers on SmartBuy",
  except: "InstaDeals",
  portal: "SmartBuy",
  unit: 150,
  base: 5,
  voucherTimes: 5,
  words: ["smartbuy", "via smart", "gyftr", "woohoo"],
  earns: [
    // InstaDeals reach the bank as "GYFTR COM"; ordinary Gyftr orders never do.
    // Two guides leave them out of the 5X rate, and a real November 2026
    // statement paid no bonus on one.
    { match: /\bgyftr com\b/, kind: "voucher", label: "Gyftr InstaDeal", times: 1, note: "InstaDeals earn ordinary points only" },
    { match: /\b(?:gyftr|woohoo)\b/, kind: "voucher", label: "Voucher", times: 5 },
    { match: /\bflight/, kind: "flight", label: "Flight", times: 5 },
    { match: /\bhotel/, kind: "hotel", label: "Hotel", times: 10 },
    { match: /\b(?:trains?|irctc|confirmtkt)\b/, kind: "train", label: "Train", times: 3 },
    { match: /\b(?:bus|redbus)\b/, kind: "bus", label: "Bus", times: 5 },
    { match: /\bpharmeasy/, kind: "shopping", label: "PharmEasy", times: 10 },
    { match: /\bigp\b/, kind: "shopping", label: "IGP", times: 10 },
    { match: /\bjockey/, kind: "shopping", label: "Jockey", times: 10 },
    { match: /\b(?:ferns|fnp)\b/, kind: "shopping", label: "Ferns N Petals", times: 10 },
    { match: /\badani/, kind: "shopping", label: "Adani One duty free", times: 10 },
    { match: /\bmyntra/, kind: "shopping", label: "Myntra", times: 5 },
    { match: /\b(?:apple|imagine|tresor)\b/, kind: "shopping", label: "Apple", times: 5 },
    { match: /./, kind: "other", label: "SmartBuy purchase", times: 5 },
  ],
  periods: [
    { from: "2025-10", totalCap: 15_000 },
    { from: "2026-07", totalCap: 15_000, voucherCap: 3_000 },
  ],
  rules: [
    "Gyftr and Woohoo vouchers earn 5X: 5 ordinary points and 20 bonus points for every full ₹150. Only the bonus points count towards a limit.",
    "Voucher bonus stops at 3,000 points a month. That sits inside the 15,000 a month for everything on SmartBuy, and both reset on the 1st.",
    "Flights, buses and Myntra earn 5X. Hotels, PharmEasy, IGP and Jockey earn 10X. Trains earn 3X. These use up the 15,000, not the voucher limit.",
    "Gyftr InstaDeals earn no bonus. Neither does a Myntra order with gold or silver in it, which cardIQ can’t see from the charge.",
  ],
  sources: [
    { label: "HDFC Bank, Infinia rewards terms", url: "https://www.hdfc.bank.in/content/dam/hdfcbankpws/in/en/personal-banking/discover-products/cards/credit-cards/infinia-credit-card/rewards-points-program-terms-and-conditions.pdf" },
    { label: "Gyftr, Insta Deals and Accelerated Rewards", url: "https://www.gyftr.com/instantvouchers/insta-deals" },
    { label: "Card Advisor, SmartBuy guide", url: "https://cardadvisor.in/articles/hdfc-smartbuy-guide", date: "2026-12-26" },
    { label: "Book1A, SmartBuy rewards guide", url: "https://book1a.com/blog/hdfc-smartbuy-rewards-guide/", date: "2026-12-11" },
    { label: "Card Maven, Infinia review", url: "https://cardmaven.in/hdfc-bank-infinia-credit-card-review/", date: "2026-12-23" },
    { label: "Great Cards, July voucher limit", url: "https://great.cards/blog/hdfc-smartbuy-voucher-devaluation/409" },
  ],
  checked_on: "2026-12-27",
};

const ISHOP_NO_BONUS: NoBonusBrands[] = [
  { from: "2026-02-01", match: /amazon pay|swiggy|kalyan|tanishq|reliance jewels/i,
    names: "Amazon Pay, Swiggy, Kalyan Jewellers, Tanishq and Reliance Jewels" },
  // Dated from the day cardIQ first read iShop's whole list, which shows a rate for every voucher but not since when.
  { from: "2027-01-02",
    match: /amazon pay|swiggy|kalyan|tanishq|reliance jewels|\bapple\b|zomato|bhima|caratlane|\bshaya\b|euphoria|\bgiva\b|\bgrt\b|alukkas|\bmia\b/i,
    names: "Amazon Pay, Apple, Bhima, CaratLane, Euphoria, Giva, GRT, Jos Alukkas, Joyalukkas, Kalyan Jewellers, Mia, Reliance Jewels, Shaya, Swiggy, Tanishq and Zomato" },
];
const [ISHOP_FROM_FEBRUARY, ISHOP_NOW] = ISHOP_NO_BONUS;

const EMERALDE: VoucherLimitSpec = {
  product_key: "icici_emeralde_private_metal",
  shop: "iShop vouchers",
  except: ISHOP_NOW.names,
  portal: "iShop",
  unit: 200,
  base: 6,
  voucherTimes: 6,
  // The bank calls iShop by its operator's name, Reward360.
  words: ["ishop", "i shop", "reward360", "reward 360"],
  ishopEmails: true,
  earns: [
    { match: /\bhotel/, kind: "hotel", label: "Hotel", times: 12 },
    { match: /\bflight/, kind: "flight", label: "Flight", times: 6 },
    { match: /\bbus\b/, kind: "bus", label: "Bus", times: 6 },
    { match: /\bvoucher/, kind: "voucher", label: "Voucher", times: 6 },
    { match: /./, kind: "other", label: "iShop purchase", times: 6 },
  ],
  noBonusBrands: ISHOP_NO_BONUS,
  periods: [{ from: "2025-10", totalCap: 18_000, dailyCap: 10_000 }],
  rules: [
    "Vouchers, flights and buses earn 6X: 6 ordinary points and 30 bonus points for every full ₹200. Hotels earn 12X.",
    "Bonus stops at 18,000 points a month and 10,000 in one day, for everything on iShop together. There is no separate voucher limit.",
    "ICICI publishes both limits. That the month runs from the 1st, and that only bonus points count, comes from Card Maven rather than ICICI.",
    `No bonus since 1 February 2026 on ${ISHOP_FROM_FEBRUARY.names} vouchers.`,
    "From 2 January 2027 cardIQ also counts none on Apple, Bhima, CaratLane, Euphoria, Giva, GRT, Jos Alukkas, Joyalukkas, Mia, Shaya and Zomato. iShop’s own list shows no points on them but not when that began, so earlier purchases still count a bonus here.",
    "ICICI’s iShop FAQ lists a 2.5% card processing fee on select vouchers, including Amazon e-Pay, Flipkart and Swiggy Money. Net Banking has no processing fee on those vouchers. Check the final checkout quote.",
  ],
  sources: [
    { label: "ICICI Bank, iShop FAQ and voucher fees", url: "https://www.icici.bank.in/ishop/faqs" },
    { label: "iShop, voucher list with points, read 2 January 2027", url: "https://www.ishoprewards.com/shopping-vouchers-list" },
    { label: "CheQ, iShop brand exclusions and base earn", url: "https://cheq.one/blog/icici-credit-card-devaluation-2026" },
    { label: "ICICI Bank, iShop limits (PDF)", url: "https://d35fe9hjas7aql.cloudfront.net/ishop1.0/prod/generic/pdf/capping_v6.pdf", date: "2025-10-07" },
    { label: "Card Maven, Emeralde Private Metal", url: "https://cardmaven.in/icici-bank-emeralde-private-metal-credit-card-review/" },
    { label: "PointsFly, iShop guide", url: "https://pointsfly.ai/blog/icici-ishop" },
  ],
  checked_on: "2026-12-27",
};

export const VOUCHER_LIMITS: Record<string, VoucherLimitSpec> = {
  [INFINIA.product_key]: INFINIA,
  [EMERALDE.product_key]: EMERALDE,
};

/** Cards with nothing to track, and the one line that says why. */
export const NO_VOUCHER_BONUS: Record<string, string> = {
  axis_magnus_burgundy: "gift cards have earned no points since 28 August 2026",
  hdfc_swiggy: "no voucher bonus found",
  hsbc_premier: "no voucher bonus found",
  hsbc_travelone: "no voucher bonus found",
};
