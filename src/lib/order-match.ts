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
//   high   = exact amount + unique candidate, AND (affinity + ≤2 days)
//            OR (no affinity but ≤5 min apart — same-purchase proximity)  → "✓"
//   medium = exact amount + unique candidate + ≤5 days (weaker signal)     → "≈"
//   low    = matched, but ambiguous / no affinity + loose timing           → "?"

import type { OrderSource } from "./parsers/orders/types";

export type TxnLite = {
  id: string;
  amount_inr: number;
  txn_at: string;
  merchant: string | null;
  txn_type: "debit" | "credit";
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
// "Same-purchase" proximity — an order email and its card charge fire within
// minutes of each other. A unique exact-amount hit inside this window is one
// event, so we auto-confirm it even without a brand-name match (mirrors the
// same-amount-within-5-min rule the duplicate detector already trusts).
const WINDOW_TIGHT_DAYS = 5 / (24 * 60); // 5 minutes

// Strings that mark a txn merchant as "belonging to" a marketplace source.
// Checked against the CURRENT merchant display name (which the user may have
// renamed), so parent-company names are included where banks use them.
// D2C sources (shopify/generic) have no fixed hint — their affinity comes from
// the brand name in the order email overlapping the bank descriptor.
const SOURCE_HINTS: Partial<Record<OrderSource, string[]>> = {
  swiggy:    ["swiggy", "bundl"],
  zomato:    ["zomato", "eternal"],
  bigbasket: ["bigbasket", "big basket", "bbnow", "bb now", "innovative retail"],
  amazon:    ["amazon", "amzn"],
  blinkit:   ["blinkit", "grofers"],
};

// Noise tokens that must never, on their own, count as a brand-name match
// between an order and a transaction (payment-gateway prefixes, generic words).
const AFFINITY_STOPWORDS = new Set([
  "raz", "razorpay", "pay", "payu", "ccav", "ccavenue", "bill", "the", "and",
  "ltd", "pvt", "llp", "inc", "india", "online", "store", "shop", "order", "www", "com",
  "private", "limited", "limi", "home", "services", "payment", "payments", "retail", "company",
]);

function daysApart(a: string, b: string): number {
  return Math.abs(new Date(a).getTime() - new Date(b).getTime()) / DAY_MS;
}

type AssociationOrder = {
  kind: "order" | "refund";
  total_amount: number | null;
  card_paid_amount?: number | null;
  order_at: string;
};

type AssociationTxn = {
  amount_inr: number;
  txn_at: string;
  txn_type: "debit" | "credit";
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
export function isOrderTxnPairCompatible(order: AssociationOrder, txn: AssociationTxn): boolean {
  const matchAmount = associationAmount(order);
  const txnAmount = positiveFiniteAmount(txn.amount_inr);
  if (matchAmount == null || txnAmount == null) return false;

  const wantType = order.kind === "refund" ? "credit" : "debit";
  if (txn.txn_type !== wantType) return false;

  const gap = validDaysApart(order.order_at, txn.txn_at);
  return gap != null
    && gap <= WINDOW_DAYS_WITH_AMOUNT
    && Math.abs(txnAmount - matchAmount) <= AMOUNT_TOLERANCE;
}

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
 *     order email, and is intentionally absent for Postbox (bank shows an
 *     unrelated "hourglass" descriptor → matched on amount+time alone).
 */
export function hasOrderTxnAffinity(order: OrderLite, txn: TxnLite): boolean {
  const merchant = (txn.merchant ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (!merchant) return false;

  // Instamart's own receipts arrive from instamart.in, while bank alerts still
  // say Swiggy/Bundl. This is a billing family, not a voucher acceptance rule.
  const instamart = /^(swiggy\s*)?instamart$/i.test(order.merchant_name?.trim() ?? "");
  const hints = instamart ? ["instamart", "swiggy", "bundl"] : SOURCE_HINTS[order.source] ?? [];
  if (hints.some((hint) => (` ${merchant} `).includes(` ${hint} `))) return true;

  const merchantTokens = new Set(brandTokens(merchant));
  const orderTokens = brandTokens(order.merchant_name);
  // Require the complete meaningful brand, rather than one shared word such
  // as “Home” in two unrelated shops. Gateway/legal suffixes carry no signal.
  return orderTokens.length > 0 && orderTokens.every((t) => merchantTokens.has(t));
}

/** One typo or a spacing difference in a sufficiently distinctive brand. */
export function hasSimilarMerchantName(order: OrderLite, txn: TxnLite): boolean {
  const a = brandTokens(order.merchant_name).join("");
  const b = brandTokens(txn.merchant).join("");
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
  const sameAmount = txns.filter(
    (t) =>
      !usedTxnIds.has(t.id) &&
      isOrderTxnPairCompatible(order, t)
  );
  if (sameAmount.length === 0) return null;

  const affine = sameAmount.filter((t) => hasOrderTxnAffinity(order, t));

  if (affine.length > 0) {
    const nearest = affine.reduce((best, t) =>
      daysApart(order.order_at, t.txn_at) < daysApart(order.order_at, best.txn_at) ? t : best
    );
    if (sameAmount.length > 1) return { txnId: nearest.id, confidence: "low" };
    const gap = daysApart(order.order_at, nearest.txn_at);
    return { txnId: nearest.id, confidence: gap <= 2 ? "high" : "medium" };
  }

  // No brand-name affinity (e.g. Postbox → bank descriptor "hourglass", or a
  // D2C brand billing via Shopflo/PayU as "Dileep Esse"/"Payu"): fall back to
  // amount + time alone. A UNIQUE exact-amount hit is a strong signal on its own
  // — KP's data shows exact amounts match the right charge ~99% of the time, and
  // an order email lands within a minute of the charge. So:
  //   • within the same-purchase window (≤5 min) → 'high', auto-confirmed: the
  //     charge and the confirmation email are effectively simultaneous, an
  //     unrecognisable bank descriptor notwithstanding;
  //   • same-/next-day (≤2 days) → 'medium' ("likely");
  //   • wider gap → 'low' ("possible", for review).
  // Two+ candidates with no name signal → refuse (the uniqueness guard above).
  if (sameAmount.length !== 1) return null;
  const gap = daysApart(order.order_at, sameAmount[0].txn_at);
  if (gap <= 2 / 24 && hasSimilarMerchantName(order, sameAmount[0])) {
    return { txnId: sameAmount[0].id, confidence: "high" };
  }
  if (gap <= WINDOW_TIGHT_DAYS) return { txnId: sameAmount[0].id, confidence: "high" };
  return { txnId: sameAmount[0].id, confidence: gap <= 2 ? "medium" : "low" };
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
    if (t.txn_type !== "debit" || usedTxnIds.has(t.id) || !hasOrderTxnAffinity(order, t)) return false;
    const gap = validDaysApart(order.order_at, t.txn_at);
    const txnAmount = positiveFiniteAmount(t.amount_inr);
    if (gap == null || gap > 2 || txnAmount == null || txnAmount >= orderTotal - AMOUNT_TOLERANCE) return false;
    const remainder = orderTotal - txnAmount;
    return Math.round(remainder * 100) <= Math.round(voucherBalance * 100);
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
  if (o.source === "generic") return 1;
  return o.itemsCount > 0 ? 3 : 2;
}
