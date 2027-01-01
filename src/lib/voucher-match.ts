// Voucher → funding card-charge matching (V2 feature C, the voucher bridge).
// Pure logic, no I/O — unit-tested in voucher-match.test.ts.
//
// Two shops sell KP vouchers, and each is matched by what its email proves:
//
//   • Gyftr. The bank names the shop ("GYFTR VIA SMARTBUY") and the email lands
//     in the SAME instant, but it never says what was paid. Gyftr often gives a
//     discount, and some purchases carry a fee, so the charge is only known to
//     be near the face value. Name + instant + a bounded amount decide.
//   • iShop. The email states the order time and the exact "Amount Paid", fee
//     included, so the charge must be that amount, minutes after the order. The
//     voucher codes themselves can arrive days later, which is why the email's
//     own time is never used.
//
// A shop's vouchers can only ever be funded by that shop's charges. Until
// 2027-01-01 every voucher was matched as if it came from Gyftr: no iShop
// purchase could link, and one was pinned to somebody else's Gyftr charge.

import type { MatchConfidence, TxnLite } from "./order-match";
import { pairBookings, type PortalBooking } from "./voucher-limits/limits";

export type VoucherLite = {
  /** Spendable balance in INR — the charge is at most this (often less). */
  faceValue: number;
  /** ISO timestamp the voucher was issued (its Gyftr email time). */
  purchasedAt: string;
};

/** One Gyftr email is one purchase batch. It can contain many voucher codes
 * funded by a single aggregate card charge. */
export type VoucherBatchLite = VoucherLite & { voucherCount: number };

export type VoucherChargeMatch = { txnId: string; confidence: MatchConfidence };

/** The shop that sold a voucher. */
export type VoucherIssuer = "gyftr" | "ishop";

const FACE_TOLERANCE = 0.75; // paise/rounding wiggle above face value
const MIN_CHARGE_RATIO = 0.75; // promotions/points can discount the batch
const DEEP_DISCOUNT_RATIO = 0.5; // flash deals, only for a charge in the same minutes
const MAX_CHARGE_RATIO = 1.10; // Gyftr/SmartBuy convenience fees observed live
const WINDOW_DAYS = 2; // issuance & charge are same-instant; window absorbs skew
const SAME_INSTANT_MIN = 60; // ≤1h apart ⇒ treat as the same event
const DEEP_DISCOUNT_MIN = 5;
const MIN_MS = 60_000;

/**
 * Which shop the bank's name for a charge points to. iShop has been billed as
 * "iShop", "I Shop", "I SHOP HTTPS://ISHOP" and "REWARD 360", which cardIQ
 * shows as "ICICI Reward Points". "Ishopchangi" is a real airport shop.
 */
export function chargeIssuer(merchant: string | null | undefined): VoucherIssuer | null {
  const text = (merchant ?? "").toLowerCase();
  if (/gyftr/.test(text)) return "gyftr";
  if (/(?:^|[^a-z0-9])(?:i ?shop|reward ?360)(?![a-z0-9])|^icici reward points$/.test(text)) return "ishop";
  return null;
}

/** Which shop an issuance email came from. Support replies quote iShop's subject. */
export function voucherIssuer(voucher: { raw_subject?: string | null; funding_source?: string | null }): VoucherIssuer | null {
  if (voucher.funding_source && voucher.funding_source !== "card") return null;
  return /\bishop\b/i.test(voucher.raw_subject ?? "") ? "ishop" : "gyftr";
}

function minutesApart(a: string, b: string): number {
  return Math.abs(new Date(a).getTime() - new Date(b).getTime()) / MIN_MS;
}

/**
 * Find the card charge that bought this voucher, or null.
 *
 * @param usedTxnIds charges already claimed (by an order or another voucher) —
 *                   one charge is never attributed twice.
 */
export function matchVoucherToCharge(
  voucher: VoucherLite,
  txns: TxnLite[],
  usedTxnIds: ReadonlySet<string> = new Set()
): VoucherChargeMatch | null {
  return matchVoucherBatchToCharge(
    { ...voucher, voucherCount: 1 },
    txns,
    usedTxnIds
  );
}

/** Match a whole Gyftr issuance email to its one aggregate funding charge. */
export function matchVoucherBatchToCharge(
  batch: VoucherBatchLite,
  txns: TxnLite[],
  usedTxnIds: ReadonlySet<string> = new Set()
): VoucherChargeMatch | null {
  const open = txns.filter(
    (t) =>
      t.txn_type === "debit" &&
      !usedTxnIds.has(t.id) &&
      chargeIssuer(t.merchant) === "gyftr" &&
      t.amount_inr > 0 &&
      t.amount_inr <= batch.faceValue * MAX_CHARGE_RATIO + FACE_TOLERANCE &&
      minutesApart(batch.purchasedAt, t.txn_at) <= WINDOW_DAYS * 24 * 60
  );
  const candidates = open.filter((t) => t.amount_inr >= batch.faceValue * MIN_CHARGE_RATIO - FACE_TOLERANCE);
  if (candidates.length === 0) {
    // A flash deal can go well below the usual discount. Accept it only when
    // one Gyftr charge sits in the same few minutes, and never call it certain.
    const beside = open.filter((t) => minutesApart(batch.purchasedAt, t.txn_at) <= DEEP_DISCOUNT_MIN);
    return beside.length === 1 && beside[0].amount_inr >= batch.faceValue * DEEP_DISCOUNT_RATIO
      ? { txnId: beside[0].id, confidence: "medium" } : null;
  }

  // Nearest in time wins; equal-time candidates are disambiguated by closeness
  // to the batch face value. A true tie is refused instead of guessing a card.
  const ranked = [...candidates].sort((a, b) =>
    minutesApart(batch.purchasedAt, a.txn_at) - minutesApart(batch.purchasedAt, b.txn_at) ||
    Math.abs(a.amount_inr - batch.faceValue) - Math.abs(b.amount_inr - batch.faceValue) ||
    a.id.localeCompare(b.id)
  );
  const nearest = ranked[0];
  const second = ranked[1];
  if (second &&
      Math.abs(minutesApart(batch.purchasedAt, nearest.txn_at) - minutesApart(batch.purchasedAt, second.txn_at)) < 1 &&
      Math.abs(Math.abs(nearest.amount_inr - batch.faceValue) - Math.abs(second.amount_inr - batch.faceValue)) <= FACE_TOLERANCE) {
    return null;
  }

  const gapMin = minutesApart(batch.purchasedAt, nearest.txn_at);
  // Same-instant + a "gyftr" descriptor + bounded aggregate amount is as
  // certain as it gets.
  // A wider gap or several same-window candidates drops to medium/low for review.
  const confidence: MatchConfidence =
    gapMin <= SAME_INSTANT_MIN ? "high" : candidates.length === 1 ? "medium" : "low";

  return { txnId: nearest.id, confidence };
}

/**
 * iShop: email id → the charge its booking was paid with. The booking states
 * the exact sum, so anything but an equal amount is refused (a charge that is
 * smaller because points paid the rest belongs to a flight, not to vouchers).
 * Pairing itself is shared with the Portal bonuses screen, so the two can never
 * disagree about what an iShop charge bought.
 */
export function matchIshopBookings(
  bookings: PortalBooking[],
  txns: TxnLite[],
  usedTxnIds: ReadonlySet<string> = new Set()
): Map<string, VoucherChargeMatch> {
  const purchases = txns
    .filter((t) => t.txn_type === "debit" && t.amount_inr > 0 && !usedTxnIds.has(t.id) && chargeIssuer(t.merchant) === "ishop")
    .map((t) => ({
      id: t.id, amount_inr: t.amount_inr, txn_at: t.txn_at, txn_type: t.txn_type,
      descriptor: "ishop", day_only: !!t.gmail_message_id?.startsWith("stmt:"),
    }));
  const amounts = new Map(purchases.map((t) => [t.id, t.amount_inr]));
  const emailsByRef = new Map<string, string[]>();
  for (const b of bookings) emailsByRef.set(b.ref, [...emailsByRef.get(b.ref) ?? [], b.id]);
  const out = new Map<string, VoucherChargeMatch>();
  for (const [txnId, booking] of pairBookings(purchases, bookings)) {
    if (booking.amount === null || Math.round(booking.amount * 100) !== Math.round(amounts.get(txnId)! * 100)) continue;
    // The same order can be confirmed by several emails; any of them may hold
    // the codes.
    for (const id of emailsByRef.get(booking.ref) ?? []) out.set(id, { txnId, confidence: "high" });
  }
  return out;
}
