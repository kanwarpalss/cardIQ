// Order → transaction matching (V2 feature C). Pure logic, no I/O —
// unit-tested in order-match.test.ts, called by /api/gmail/orders/sync.
//
// Philosophy: a WRONG match shown confidently is worse than no match
// (same principle as the manual-first rewards decision, SPEC §5 2026-07-08).
// Every rule below errs toward "no match" or "low confidence":
//
//   • Amount must match to within ₹0.75 (covers bank rounding of paise).
//   • Date window is ±5 days (order email lands around delivery; the card
//     charge happens at order time — Swiggy/Zomato same-day, BigBasket
//     slot-delivery up to a few days apart).
//   • 'order' emails match DEBIT txns; 'refund' emails match CREDIT txns.
//   • Merchant affinity (bank descriptor matches a source keyword like
//     "swiggy", OR shares a brand token with the order — "Raz*inmarwar" ↔ the
//     Inmarwar order email) is what buys HIGH/MEDIUM confidence.
//   • Without affinity we match on amount + time alone, but only when the
//     exact-amount candidate is UNIQUE in the window — then it's 'low'
//     ("? possible match"). Two+ candidates with no name signal → refuse.
//     (This is how D2C brands whose bank descriptor doesn't match the brand
//     name — e.g. Postbox billing as "hourglass" — still link up.)
//   • An order without a real positive amount is never associated. Amazon
//     delivery notices are fulfilment updates, not payment evidence.
//
// Confidence semantics (rendered in the UI):
//   high   = exact amount + unique candidate + credible merchant and timing  → "✓"
//   medium = exact amount + unique candidate + ≤5 days (weaker signal)     → "≈"
//   low    = matched, but ambiguous / no affinity + loose timing           → "?"

import type { OrderSource } from "./parsers/orders/types";
import { diningBillingPlatform, isBankEntry, isDiningSource, isGatewayOnly, paymentPayee, sameBillingBrand } from "./order-merchant";

export type TxnLite = {
  id: string;
  amount_inr: number;
  txn_at: string;
  merchant: string | null;
  txn_type: "debit" | "credit";
  /** Rows added from a statement start "stmt:" and carry a day, not a real time. */
  gmail_message_id?: string | null;
};

export type OrderLite = {
  source: OrderSource;
  kind: "order" | "refund";
  total_amount: number | null;
  /** Direct-card portion of a split payment. When present, this—not the full
   * order total—is what must equal the bank transaction. */
  card_paid_amount?: number | null;
  order_at: string;
  /** Brand/store name (marketplace restaurant, or D2C brand from the sender). */
  merchant_name?: string | null;
  /** Bank names KP has already confirmed for this shop (see learnedBillingNames). */
  billed_as?: readonly string[];
};

export type MatchConfidence = "high" | "medium" | "low";
export type OrderMatch = { txnId: string; confidence: MatchConfidence };
export type SplitOrderMatch = OrderMatch & { cardAmount: number; voucherAmount: number };

// The review state machine (migration 014). Only 'unmatched' orders are
// (re-)matched; 'rejected' is a permanent dead-end (reject = permanent unlink).
export type ReviewStatus = "unmatched" | "pending" | "confirmed" | "rejected";

/**
 * Review status a freshly-proposed match starts in:
 *   high  → 'confirmed' (auto — exact amount + brand affinity + same day, the
 *           129/197 obvious cases KP shouldn't have to rubber-stamp)
 *   med/low → 'pending' (waits in the Review queue for a thumbs-up)
 * This is the single home of the auto-confirm policy — UI and sync both defer
 * to it (ARCH-04: one source of truth).
 */
export function reviewStatusFor(confidence: MatchConfidence): "confirmed" | "pending" {
  return confidence === "high" ? "confirmed" : "pending";
}

const AMOUNT_TOLERANCE = 0.75;
const DAY_MS = 86_400_000;
const WINDOW_DAYS_WITH_AMOUNT = 5;

// Strings that mark a txn merchant as "belonging to" a marketplace source.
// Checked against the CURRENT merchant display name (which the user may have
// renamed), so parent-company names are included where banks use them.
// D2C sources (shopify/generic) have no fixed hint — their affinity comes from
// the brand name in the order email overlapping the bank descriptor.
const SOURCE_HINTS: Partial<Record<OrderSource, string[]>> = {
  swiggy:    ["swiggy", "bundl", "bundltechnologie", "instamart"],
  zomato:    ["zomato", "eternal"],
  bigbasket: ["bigbasket", "big basket", "bbnow", "bb now", "innovative retail"],
  amazon:    ["amazon", "amzn"],
  blinkit:   ["blinkit", "grofers"],
  bookmyshow: ["bookmyshow", "book my show", "bigtree"],
  ishop:      ["ishop", "i shop"],
  traveledge: ["vernost", "travel edge", "traveledge"],   // Vernost runs Axis Travel Edge
  // SmartBuy sells each partner's tickets under that partner's billing name.
  apple:      ["apple"],
  ikea:       ["ikea"],
  smartbuy:   ["smartbuy", "sb emt flight", "sb ct flight", "sb yatra flight", "yatra flight via", "ct flight via", "emt flight via", "goibibo"],
};

/** Shops without a reader of their own here whose charges always say who they are. */
const OTHER_KNOWN_SHOPS = ["uber", "flipkart", "myntra", "airtel", "starbucks"];

// Noise tokens that must never, on their own, count as a brand-name match
// between an order and a transaction (payment-gateway prefixes, generic words).
const AFFINITY_STOPWORDS = new Set([
  "raz", "razorpay", "pay", "payu", "ccav", "ccavenue", "bill", "the", "and",
  "ltd", "pvt", "llp", "inc", "india", "online", "store", "shop", "order", "www", "com",
  "private", "limited", "limi", "home", "services", "payment", "payments", "retail", "company",
]);
const BILLING_ALIASES: Record<string, readonly string[]> = {
  "hourglass design": ["hourglass"],
};
/** Shops billed under their company's name, which banks cut short ("Tata Unisto").
 *  Both sides are squash()ed first. */
const COMPANY_NAMES: ReadonlyArray<[shop: RegExp, billed: RegExp]> = [
  [/^igp$/, /^(?:igp(?:com)?(?:viasmartbuy)?$|intermeshshopping)/], // Intermesh Shopping Network
  [/^homecentre/, /^landma(?:rk(?:online.*)?)?$/],  // Landmark Online India
  [/^tatacliq/, /^tataunisto/],                    // Tata UniStore
  [/^wholetruth/, /^fitshit/],                     // Fitshit Health Solutions
];

function daysApart(a: string, b: string): number {
  return Math.abs(new Date(a).getTime() - new Date(b).getTime()) / DAY_MS;
}

type AssociationOrder = {
  kind: "order" | "refund";
  source?: OrderSource;
  merchant_name?: string | null;
  total_amount: number | null;
  card_paid_amount?: number | null;
  order_at: string;
  billed_as?: readonly string[];
};

type AssociationTxn = {
  amount_inr: number;
  txn_at: string;
  txn_type: "debit" | "credit";
  merchant?: string | null;
};

function positiveFiniteAmount(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

function associationAmount(order: AssociationOrder): number | null {
  // A refund's amount is the refund itself. A card_paid_amount retained from
  // the original split purchase must never replace it.
  return positiveFiniteAmount(
    order.kind === "refund" ? order.total_amount : order.card_paid_amount ?? order.total_amount
  );
}

const ISO_INSTANT =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(Z|([+-])(\d{2}):(\d{2}))$/;

export function instantMillis(value: string): number | null {
  const parts = ISO_INSTANT.exec(value);
  if (!parts) return null;

  const [, year, month, day, hour, minute, second, , , offsetHour, offsetMinute] = parts;
  const y = Number(year), mo = Number(month), d = Number(day);
  const calendar = new Date(Date.UTC(y, mo - 1, d));
  if (
    calendar.getUTCFullYear() !== y ||
    calendar.getUTCMonth() !== mo - 1 ||
    calendar.getUTCDate() !== d ||
    Number(hour) > 23 ||
    Number(minute) > 59 ||
    Number(second) > 59 ||
    (offsetHour != null && Number(offsetHour) > 23) ||
    (offsetMinute != null && Number(offsetMinute) > 59)
  ) {
    return null;
  }

  const millis = Date.parse(value);
  return Number.isFinite(millis) ? millis : null;
}

function validDaysApart(a: string, b: string): number | null {
  const first = instantMillis(a);
  const second = instantMillis(b);
  return first == null || second == null ? null : Math.abs(first - second) / DAY_MS;
}

/**
 * The minimum evidence every persisted order ↔ card-charge link must retain.
 * This is shared by the matcher, Review API, and Spend enrichment so historic
 * bad links cannot bypass today's matching rules.
 */
export function isOrderTxnPairCompatible(
  order: AssociationOrder,
  txn: AssociationTxn,
  { previouslyApproved = false }: { previouslyApproved?: boolean } = {}
): boolean {
  const matchAmount = associationAmount(order);
  const txnAmount = positiveFiniteAmount(txn.amount_inr);
  if (matchAmount == null || txnAmount == null) return false;

  const wantType = order.kind === "refund" ? "credit" : "debit";
  if (txn.txn_type !== wantType) return false;

  const gap = validDaysApart(order.order_at, txn.txn_at);
  return gap != null
    && gap <= WINDOW_DAYS_WITH_AMOUNT
    && Math.abs(txnAmount - matchAmount) <= AMOUNT_TOLERANCE
    && hasEligiblePayee(order, txn, gap, previouslyApproved);
}

function hasEligiblePayee(order: AssociationOrder, txn: AssociationTxn, gap: number, previouslyApproved: boolean): boolean {
  if (isBankEntry(txn.merchant) || isGatewayOnly(txn.merchant) || isGatewayOnly(order.merchant_name)) return false;
  if (order.source === "generic" && diningBillingPlatform(order.merchant_name)) return false;
  if (order.source === "razorpay" && (!order.merchant_name || diningBillingPlatform(order.merchant_name))) return false;
  const platform = diningBillingPlatform(txn.merchant);
  // A distinctive restaurant or the platform named by its receipt is evidence.
  // A payment that only names the platform is relevant for a short window.
  if (isDiningSource(order.source)) {
    return !diningBillingPlatform(order.merchant_name) && !!order.merchant_name && gap <= 1
      && (platform ? platform === order.source : hasMerchantAffinity(order, txn) || previouslyApproved);
  }
  return !platform;
}

/** One comparable word: "www.The-Shop.com" and "THE SHOP THE SHOP" are both "shop". */
const squash = (name: string | null | undefined) =>
  (name ?? "").toLowerCase().replace(/\.(?:com|in|co\.in)\b/g, "").replace(/^(?:https?:\/\/)?www[\s.]+/, "")
    .replace(/[^a-z0-9]+/g, "").replace(/^(.{4,})\1$/, "$1").replace(/^the(?=.{4})/, "");

/** Wallets and pay-later apps stand in for any shop, so their name teaches nothing. */
const PAYMENT_APP = /^(?:paytm|one97|(?:one)?mobikwik|(?:get)?simpl|phonepe|googlepay|amazon|cred|lazypay|freecharge|payzapp|smartbuy|airtelpayments)/;

/**
 * Shops KP has matched by hand → the names their charges carry. "Oak Tray" may be
 * billed as "Lifestyle99"; once he has said so, the next one needs no asking.
 */
export function learnedBillingNames(confirmedByHand: ReadonlyArray<{ shop: string | null; charge: string | null }>): Map<string, string[]> {
  const names = new Map<string, string[]>();
  for (const { shop, charge } of confirmedByHand) {
    const key = squash(shop), billed = squash(paymentPayee(charge));
    if (key.length < 3 || billed.length < 4 || isGatewayOnly(shop) || PAYMENT_APP.test(billed) || diningBillingPlatform(charge)) continue;
    if (!names.get(key)?.includes(billed)) names.set(key, [...names.get(key) ?? [], billed]);
  }
  return names;
}
export const learnedFor = (names: ReadonlyMap<string, string[]>, shop: string | null) => names.get(squash(shop));

/** Significant lowercase tokens (len ≥ 4, non-stopword) of a merchant string. */
function brandTokens(name: string | null | undefined): string[] {
  if (!name) return [];
  return name
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 4 && !AFFINITY_STOPWORDS.has(t));
}

/**
 * Does this transaction "belong to" the order's merchant?
 *   • marketplace sources → the bank descriptor contains a known source hint;
 *   • any source → the order's brand name shares a significant token with the
 *     txn merchant. This is what links "Raz*inmarwar" (bank) to the Inmarwar
 *     order email. Unrecognised descriptors can be proposed for review.
 */
export function hasOrderTxnAffinity(order: OrderLite, txn: TxnLite): boolean {
  return (isDiningSource(order.source) && diningBillingPlatform(txn.merchant) === order.source)
    || hasMerchantAffinity(order, txn);
}

function hasMerchantAffinity(order: AssociationOrder, txn: AssociationTxn): boolean {
  const merchant = paymentPayee(txn.merchant).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (!merchant) return false;

  // Instamart's own receipts arrive from instamart.in, while bank alerts still
  // say Swiggy/Bundl. This is a billing family, not a voucher acceptance rule.
  const instamart = /^(swiggy\s*)?instamart$/i.test(order.merchant_name?.trim() ?? "");
  const hints = instamart ? ["instamart", "swiggy", "bundl"] : order.source ? SOURCE_HINTS[order.source] ?? [] : [];
  if (hints.some((hint) => (` ${merchant} `).includes(` ${hint} `))) return true;
  if (sameBillingBrand(order.merchant_name, txn.merchant)) return true;

  // The very same name. Short ones (IGP, PVR, H&M) leave no brand tokens below.
  const whole = squash(order.merchant_name), billed = squash(paymentPayee(txn.merchant));
  if (whole.length >= 2 && !AFFINITY_STOPWORDS.has(whole) && whole === billed) return true;
  if (order.billed_as?.includes(billed)) return true;
  if (COMPANY_NAMES.some(([shop, company]) => shop.test(whole) && company.test(billed))) return true;

  const tokens = brandTokens(merchant);
  const merchantTokens = new Set(tokens);
  const orderTokens = brandTokens(order.merchant_name);
  const aliases = BILLING_ALIASES[orderTokens.join(" ")] ?? [];
  if (aliases.some(alias => merchantTokens.has(alias))) return true;
  // Require the complete meaningful brand, rather than one shared word such
  // as “Home” in two unrelated shops. Gateway/legal suffixes carry no signal.
  return orderTokens.length > 0 && (orderTokens.every((t) => merchantTokens.has(t))
    || orderTokens.join("") === tokens.join(""));
}

/** One typo or a spacing difference in a sufficiently distinctive brand, or the
 *  same name cut short: banks print "Nukkad" for "Nukkad Tales", and gateways
 *  join "Bathandbodyworks". Only a shared beginning counts, never a substring, and
 *  a shop's whole name must end where a word of the bank's does ("Juniper" is not
 *  "Juniperus Labs"). */
export function hasSimilarMerchantName(order: OrderLite, txn: TxnLite): boolean {
  const shop = squash(order.merchant_name), payee = paymentPayee(txn.merchant), bank = squash(payee);
  const enough = (name: string) => name.length >= 6 && !AFFINITY_STOPWORDS.has(name);
  if (enough(bank) && shop.startsWith(bank)) return true;
  const words = payee.split(/[^A-Za-z0-9]+/).filter(Boolean);
  if (enough(shop) && words.some((_, i) => squash(words.slice(0, i + 1).join(" ")) === shop)) return true;
  const a = brandTokens(order.merchant_name).join("");
  const b = brandTokens(paymentPayee(txn.merchant)).join("");
  if (Math.min(a.length, b.length) < 7 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length >= b.length) i++;
    if (b.length >= a.length) j++;
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

const NEAR_MS = 30 * 60_000, NEAR_NAMED_MS = 2 * 3_600_000, FAR_MS = 12 * 3_600_000;

/** A statement row knows its day, not its time. So does an alert without a time,
 *  which is stored as noon in India. */
export const hasClockTime = (t: Pick<TxnLite, "txn_at" | "gmail_message_id">) =>
  !t.gmail_message_id?.startsWith("stmt:") && !/T06:30:00(?:\.0+)?(?:Z|\+00:00)$/.test(t.txn_at);

/**
 * Is `near` minutes from `at` while every one of `others` is at least half a day
 * further off? Then the clock has settled which of several equal amounts it is:
 * a ₹500 order at 10:02 is not last Tuesday's ₹500 charge. When the charge carries
 * the shop's `named`, two hours is near: food receipts arrive after the delivery.
 */
export function clockSettles(at: string, near: string, others: readonly string[], named = false): boolean {
  const start = instantMillis(at), hit = instantMillis(near);
  if (start == null || hit == null || Math.abs(hit - start) > (named ? NEAR_NAMED_MS : NEAR_MS)) return false;
  return others.every(other => {
    const ms = instantMillis(other);
    return ms != null && Math.abs(ms - start) >= FAR_MS;
  });
}

/**
 * Find the transaction this order belongs to, or null.
 *
 * @param usedTxnIds txns already claimed by another order in this run —
 *                   one transaction never gets two orders.
 */
export function matchOrderToTxn(
  order: OrderLite,
  txns: TxnLite[],
  usedTxnIds: ReadonlySet<string> = new Set()
): OrderMatch | null {
  const matchAmount = associationAmount(order);
  if (matchAmount == null) return null;

  // ── Amount-bearing orders. ──
  // Another receipt reserving a debit does not erase evidence that two
  // indistinguishable debits exist.
  const sameAmount = txns.filter((t) => isOrderTxnPairCompatible(order, t));
  const available = sameAmount.filter((t) => !usedTxnIds.has(t.id));
  const affine = available.filter((t) => hasOrderTxnAffinity(order, t));
  const settled = (t: TxnLite, named: boolean) => sameAmount.length === 1 || (sameAmount.every(hasClockTime)
    && clockSettles(order.order_at, t.txn_at, sameAmount.filter(x => x.id !== t.id).map(x => x.txn_at), named));

  if (affine.length > 0) {
    const nearest = affine.reduce((best, t) =>
      daysApart(order.order_at, t.txn_at) < daysApart(order.order_at, best.txn_at) ? t : best
    );
    if (!settled(nearest, true)) return { txnId: nearest.id, confidence: "low" };
    const gap = daysApart(order.order_at, nearest.txn_at);
    return { txnId: nearest.id, confidence: gap <= 2 ? "high" : "medium" };
  }

  // An unknown merchant plus a unique, timely amount is a useful proposal.
  // Only a close spelling match for a distinctive brand can skip review.
  if (!available.length) return null;
  const candidate = available.reduce((best, t) =>
    daysApart(order.order_at, t.txn_at) < daysApart(order.order_at, best.txn_at) ? t : best);
  if (!settled(candidate, false)) return null;
  // Swiggy or Amazon always bill under a name we know, so for them a charge that
  // says something else needs to be the only one of its amount.
  if (sameAmount.length > 1 && SOURCE_HINTS[order.source]) return null;
  const gap = daysApart(order.order_at, candidate.txn_at);
  if (order.source === "razorpay") return null;
  // A charge that names a different known shop, or an order from a shop whose
  // billing name we know, is only worth asking about when the clocks agree
  // (a wallet or pay-later app paid). Days apart it is a coincidence of price.
  const names = ` ${(candidate.merchant ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
  const knownShop = !!SOURCE_HINTS[order.source] || [...OTHER_KNOWN_SHOPS, ...Object.values(SOURCE_HINTS).flat()].some(h => names.includes(` ${h} `));
  const near = hasClockTime(candidate) ? 2 / 24 : 14 / 24;
  if (knownShop && gap > near) return null;
  if (gap <= near && hasSimilarMerchantName(order, candidate)) {
    return { txnId: candidate.id, confidence: "high" };
  }
  return { txnId: candidate.id, confidence: gap <= 2 ? "medium" : "low" };
}

/**
 * Conservatively infer a voucher+card split when the merchant email only
 * exposes the full order total. The direct charge must share merchant affinity,
 * be unique in a tight two-day window, and leave a remainder that available
 * compatible voucher balance can fully cover. No name-only or amount-only
 * fallback is allowed here: inference has to be stronger than ordinary review.
 */
export function matchSplitOrderToTxn(
  order: OrderLite,
  txns: TxnLite[],
  availableVoucherBalance: number,
  usedTxnIds: ReadonlySet<string> = new Set()
): SplitOrderMatch | null {
  const orderTotal = positiveFiniteAmount(order.total_amount);
  const voucherBalance = positiveFiniteAmount(availableVoucherBalance);
  if (order.kind !== "order" || orderTotal == null || orderTotal <= AMOUNT_TOLERANCE) return null;
  if (order.card_paid_amount != null || voucherBalance == null || voucherBalance <= AMOUNT_TOLERANCE) return null;

  const candidates = txns.filter((t) => {
    const txnAmount = positiveFiniteAmount(t.amount_inr);
    if (t.txn_type !== "debit" || usedTxnIds.has(t.id) || txnAmount == null || txnAmount >= orderTotal - AMOUNT_TOLERANCE) return false;
    const remainder = orderTotal - txnAmount;
    if (Math.round(remainder * 100) > Math.round(voucherBalance * 100)) return false;
    const gap = validDaysApart(order.order_at, t.txn_at);
    return gap != null && gap <= 2 && !isBankEntry(t.merchant) && hasOrderTxnAffinity(order, t);
  });
  if (candidates.length !== 1) return null;
  const t = candidates[0];
  return {
    txnId: t.id,
    confidence: "high",
    cardAmount: t.amount_inr,
    voucherAmount: Math.round((orderTotal - t.amount_inr) * 100) / 100,
  };
}

/**
 * Match-priority rank for the sync/audit loop: the RICHEST order claims a
 * transaction first, so a merchant's own email (with items) always wins over a
 * payment-gateway confirmation for the same charge.
 *   3 = merchant email WITH item detail (Postbox, Swiggy, …)
 *   2 = merchant email, no items (marketplace receipt without a line list)
 *   1 = generic merchant receipt
 *   0 = payment gateway (Razorpay) — a signal only; fills a txn nothing else did
 * Higher first. Razorpay never displaces a real merchant order.
 */
export function orderMatchRank(o: { source: OrderSource; itemsCount: number }): number {
  if (o.source === "razorpay") return 0;
  if (isDiningSource(o.source)) return 3;
  if (o.source === "generic") return 1;
  return o.itemsCount > 0 ? 3 : 2;
}
