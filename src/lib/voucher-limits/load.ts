import type { SupabaseClient } from "@supabase/supabase-js";
import { spendAccounts } from "../card-year-spend";
import { fetchAllPaginated, type PageResult } from "../paginate";
import { istDay } from "../rewards/dates";
import { isMissingTableError } from "../supabase/errors";
import { voucherKey, withoutRepeats, type RepeatableVoucher } from "../voucher-repeats";
import {
  buildLimitCharges, chargeDescriptor, limitMonths, pairBookings, parseIshopBooking,
  type IssuedVoucher, type LimitCharge, type LooseRefund, type PortalTxn,
} from "./limits";
import { VOUCHER_LIMITS } from "./rules";

// Loads the purchases that use up each card's bonus-point limits. Read-only.
//
// Server only: just the bank's email text says a Myntra order went through
// SmartBuy, or what an "iShop" charge bought. That text is read here and never
// sent to the browser.

export type LimitCard = {
  id: string; last4: string; nickname: string | null; product_key: string;
  charges: LimitCharge[]; looseRefunds: LooseRefund[];
};
export type VoucherLimitsPayload = {
  cards: LimitCard[];
  /** Cards with no voucher limit to track; the view explains why in one line. */
  others: { id: string; nickname: string | null; product_key: string }[];
  last_sync: string | null;
  error?: string;
};

/** A plain sentence that is safe to show on screen. */
export class VoucherLimitsError extends Error {}

type TxnRow = {
  id: string; card_last4: string; amount_inr: number | string; txn_at: string; txn_type: "debit" | "credit";
  merchant: string | null; raw_body: string | null; gmail_message_id: string | null;
};
type MailRow = { gmail_message_id: string; raw_from: string | null; raw_subject: string | null; raw_body: string | null };
type VoucherRow = RepeatableVoucher & { brand: string; txn_id: string | null; gmail_message_id: string };

export async function loadVoucherLimits(sb: SupabaseClient, userId: string, now = new Date()): Promise<VoucherLimitsPayload> {
  const [cards, settings] = await Promise.all([
    sb.from("cards").select("id, product_key, nickname, last4, anniversary_date").eq("user_id", userId).order("created_at").order("id"),
    sb.from("user_settings").select("last_gmail_sync_at").eq("user_id", userId).maybeSingle(),
  ]);
  if (cards.error) throw new VoucherLimitsError("Couldn’t load your cards. Please retry.");
  if (settings.error) throw new VoucherLimitsError("Couldn’t check when card alerts last synced. Please retry.");
  const accounts = spendAccounts(cards.data ?? []);
  const tracked = accounts.filter(a => VOUCHER_LIMITS[a.card.product_key]);
  const others = accounts.filter(a => !VOUCHER_LIMITS[a.card.product_key])
    .map(({ card }) => ({ id: card.id, nickname: card.nickname, product_key: card.product_key }));
  const last_sync = settings.data?.last_gmail_sync_at ?? null;
  if (!tracked.length) return { cards: [], others, last_sync };

  const specs = tracked.map(a => VOUCHER_LIMITS[a.card.product_key]);
  const since = `${limitMonths(specs, istDay(now)).at(-1)}-01T00:00:00+05:30`;
  // An issuance email can precede the card charge across midnight.
  const evidenceSince = new Date(Date.parse(since) - 86_400_000);
  // A wide net to keep the download small; chargeDescriptor() decides for real.
  const words = [...new Set(specs.flatMap(s => s.words))];
  const mentions = words.flatMap(w => [`raw_body.ilike.*${w}*`, `merchant.ilike.*${w}*`]).join(",");

  const [txns, mails, vouchers] = await Promise.all([
    fetchAllPaginated<TxnRow>((from, size) => sb.from("transactions")
      .select("id, card_last4, amount_inr, txn_at, txn_type, merchant, raw_body, gmail_message_id", from === 0 ? { count: "exact" } : undefined)
      .eq("user_id", userId).in("card_last4", tracked.flatMap(a => a.last4s)).gte("txn_at", since).or(mentions)
      .order("id").range(from, from + size - 1) as unknown as Promise<PageResult<TxnRow>>),
    fetchAllPaginated<MailRow>((from, size) => sb.from("gmail_seen_messages")
      .select("gmail_message_id, raw_from, raw_subject, raw_body", from === 0 ? { count: "exact" } : undefined)
      .eq("user_id", userId).ilike("raw_from", "%donotreply@ishoprewards.com%").gte("internal_date", evidenceSince.getTime())
      .order("internal_date").order("gmail_message_id").range(from, from + size - 1) as unknown as Promise<PageResult<MailRow>>),
    fetchAllPaginated<VoucherRow>((from, size) => sb.from("vouchers")
      .select("id, brand, brand_key, face_value, code, purchased_at, txn_id, gmail_message_id", from === 0 ? { count: "exact" } : undefined)
      .eq("user_id", userId).gte("purchased_at", evidenceSince.toISOString())
      .order("id").range(from, from + size - 1) as unknown as Promise<PageResult<VoucherRow>>),
  ]);
  // Without the charges there is no answer. Without the emails or vouchers a
  // hotel or an excluded brand would be counted wrongly, so don't guess either.
  if (txns.error || mails.error || vouchers.error && !isMissingTableError(vouchers.error)) {
    throw new VoucherLimitsError("Couldn’t load your portal purchases. Please retry.");
  }

  const bookings = mails.rows.flatMap(m => parseIshopBooking({
    id: m.gmail_message_id, from: m.raw_from ?? "", subject: m.raw_subject ?? "", body: m.raw_body ?? "",
  }) ?? []);
  const portalCards = tracked.map(({ card, last4s }) => {
    const spec = VOUCHER_LIMITS[card.product_key];
    const portal = txns.rows.flatMap((t): PortalTxn[] => {
      if (!last4s.includes(t.card_last4)) return [];
      const descriptor = chargeDescriptor(spec, t.raw_body, t.merchant);
      return descriptor ? [{
        id: t.id, amount_inr: Number(t.amount_inr), txn_at: t.txn_at, txn_type: t.txn_type, descriptor,
        day_only: !!t.gmail_message_id?.startsWith("stmt:"),
      }] : [];
    });
    return { card, spec, portal };
  });

  // Competing cards must not claim the same booking. Give a canonical wallet
  // row the funding link from its copies only when they agree.
  const debits = portalCards.flatMap(({ portal }) => portal.filter(t => t.txn_type === "debit"));
  const debitIds = new Set(debits.map(t => t.id));
  const paired = pairBookings(portalCards.filter(({ spec }) => spec.ishopEmails)
    .flatMap(({ portal }) => portal.filter(t => t.txn_type === "debit")), bookings);
  const chargeByRef = new Map([...paired].map(([id, booking]) => [booking.ref, id]));
  const chargeByEmail = new Map(bookings.map(booking => [booking.id, chargeByRef.get(booking.ref)]));
  const byVoucher = new Map<string, Set<string>>();
  for (const row of vouchers.rows) {
    const key = voucherKey(row) ?? row.id;
    const claims = byVoucher.get(key) ?? new Set<string>();
    if (row.txn_id && debitIds.has(row.txn_id)) claims.add(row.txn_id);
    const bookingCharge = chargeByEmail.get(row.gmail_message_id);
    if (bookingCharge) claims.add(bookingCharge);
    byVoucher.set(key, claims);
  }
  const issued: IssuedVoucher[] = withoutRepeats(vouchers.rows).map(v => {
    const claims = byVoucher.get(voucherKey(v) ?? v.id);
    return {
      id: v.id, txn_id: claims?.size === 1 ? [...claims][0] : null, gmail_message_id: v.gmail_message_id,
      brand: v.brand, brand_key: v.brand_key, face_value: Number(v.face_value), code: v.code ?? null,
    };
  });
  const limitCards: LimitCard[] = portalCards.map(({ card, spec, portal }) => ({
    id: card.id, last4: card.last4, nickname: card.nickname, product_key: card.product_key,
    ...buildLimitCharges(spec, portal, bookings, issued, paired),
  }));
  return { cards: limitCards, others, last_sync };
}
