import { isGatewayOnly } from "./order-merchant";
import { isNeverAnOrder, parseOrderEmail } from "./parsers/orders/registry";
import type { OrderItem, ParsedOrder } from "./parsers/orders/types";
import { normalizeBrand } from "./voucher-bridge";

export type StoredReceipt = {
  user_id: string; gmail_message_id: string; raw_from: string | null; raw_subject: string | null;
  raw_body: string | null; internal_date: number | string | null;
  /** Only a mail downloaded just now still has its HTML; the saved copy is text. */
  html?: string;
};
export type StoredOrder = {
  id: string; gmail_message_id: string; order_at: string; source: string; kind: string; merchant_name: string | null; order_ref: string | null;
  total_amount: number | null; card_paid_amount: number | null; voucher_paid_amount: number | null; voucher_brand_key: string | null;
  payment_evidence: string | null; items: OrderItem[] | null; txn_id: string | null; review_status: string; match_reviewed_at?: string | null;
};
export type OrderPatch = Partial<Omit<StoredOrder, "id" | "gmail_message_id" | "order_at">>;
export type OrderUpdate = { id: string; before: StoredOrder; patch: OrderPatch };

const portions = (p: ParsedOrder) => ({
  total_amount: p.total_amount ?? null,
  card_paid_amount: p.card_paid_amount ?? null,
  voucher_paid_amount: p.voucher_paid_amount ?? null,
  voucher_brand_key: p.voucher_brand ? normalizeBrand(p.voucher_brand) : null,
  payment_evidence: p.voucher_paid_amount != null && p.voucher_paid_amount > 0 ? "email" : null,
});

/** Labels, codes and markup that older readers mistook for a product name. */
const BROKEN_NAME = /^\d+\)|^(?:SKU|Order ID)\b|\bSKU:|&#\d+;|\bMRP$|\bColou?r:|^Flight$|\bUnit Price\b|between 12:00 AM/i;
const good = (items: OrderItem[] | null) => (items ?? []).filter(i => !BROKEN_NAME.test(i.name)).length;
/** Worth replacing: none were read, or some are broken and the new list loses nothing. */
const betterItems = (old: OrderItem[] | null, now: OrderItem[]) =>
  now.length > 0 && good(old) < (old?.length || 1) && now.length >= good(old) && good(now) === now.length;

/** Replies, forwards and cancellations quote an order that has its own email. */
const RETELLS_AN_ORDER = /^\s*(?:re|fwd?)\s*:|\bcancel/i;

/** KP decided this row by hand, so only an empty item list may be filled in. */
const decidedByHand = (o: StoredOrder) =>
  o.payment_evidence === "manual" || !!o.match_reviewed_at || o.review_status === "rejected";

function correction(o: StoredOrder, p: ParsedOrder): OrderPatch {
  const next: OrderPatch = {};
  if (betterItems(o.items, p.items)) next.items = p.items;
  // A confirmed link was made on the stored amount. Leave everything it rests on.
  const settled = decidedByHand(o) || (!!o.txn_id && o.review_status === "confirmed");
  if (settled || o.kind !== p.kind) return o.review_status === "rejected" ? {} : next;
  // The saved text has lost the markings that told Shopify apart.
  if (p.source !== "generic") next.source = p.source;
  next.merchant_name = p.merchant_name ?? o.merchant_name;
  next.order_ref = p.order_ref ?? o.order_ref;
  if ((p.total_amount ?? 0) > 0) {
    const inferred = !!o.payment_evidence?.startsWith("inferred") && p.voucher_paid_amount == null && o.total_amount === p.total_amount;
    if (!inferred) Object.assign(next, portions(p));
    if (!o.voucher_paid_amount && !next.voucher_paid_amount) delete next.voucher_paid_amount; // nothing and ₹0 mean the same
  }
  return next;
}

/**
 * Read every saved receipt again with today's readers. Returns what to add, what
 * to correct, and rows that were never purchases. Never touches Gmail, never
 * changes a link or a decision, and never deletes. Nothing older than `since`
 * (the first card charge) is added: it could never be matched to anything.
 */
export function planStoredOrderRepair(mails: readonly StoredReceipt[], orders: readonly StoredOrder[], userId: string, since = 0) {
  const byMail = new Map(orders.map(o => [o.gmail_message_id, o]));
  const seen = new Set<string>();
  const inserts: Array<OrderPatch & { user_id: string; gmail_message_id: string; order_at: string; raw_subject: string }> = [];
  const updates: OrderUpdate[] = [];
  const notPurchases: OrderUpdate[] = [];
  const gatewayLinks: StoredOrder[] = [];
  for (const mail of [...mails].sort((a, b) => a.gmail_message_id.localeCompare(b.gmail_message_id))) {
    if (mail.user_id !== userId || seen.has(mail.gmail_message_id)) continue;
    seen.add(mail.gmail_message_id);
    const from = mail.raw_from ?? "", subject = mail.raw_subject ?? "";
    const stored = byMail.get(mail.gmail_message_id);
    if (stored && isNeverAnOrder(from, subject)) {
      if (stored.review_status === "confirmed" && isGatewayOnly(stored.merchant_name)) gatewayLinks.push(stored);
      else if (!decidedByHand(stored) && stored.review_status !== "confirmed")
        notPurchases.push({ id: stored.id, before: stored, patch: { review_status: "rejected", txn_id: null } });
      continue;
    }
    const p = parseOrderEmail(from, subject, mail.raw_body ?? "", mail.html ?? "");
    if (!p) continue;
    if (stored) {
      const wanted = correction(stored, p);
      const patch = Object.fromEntries(Object.entries(wanted)
        .filter(([key, value]) => JSON.stringify(stored[key as keyof StoredOrder] ?? null) !== JSON.stringify(value ?? null)));
      if (Object.keys(patch).length) updates.push({ id: stored.id, before: stored, patch });
      continue;
    }
    const stamp = mail.internal_date == null ? NaN : Number(mail.internal_date);
    if (RETELLS_AN_ORDER.test(subject)) continue;
    if (!Number.isFinite(stamp) || stamp <= 0 || stamp < since || !Number.isFinite(new Date(stamp).getTime())) continue;
    if (!Number.isFinite(p.total_amount) || !(p.total_amount! > 0)) continue;
    // The catch-all reader found nothing but a few rupees: that is a misreading.
    if (p.source === "generic" && !p.items.length && p.total_amount! < 50) continue;
    inserts.push({ user_id: userId, gmail_message_id: mail.gmail_message_id, source: p.source, kind: p.kind, order_ref: p.order_ref ?? null,
      merchant_name: p.merchant_name ?? null, ...portions(p), order_at: new Date(stamp).toISOString(), items: p.items, raw_subject: subject });
  }
  // "PayU" on a restaurant's charge hides the restaurant. It gives way, but only
  // once the shop's own receipt for the same amount and day is there to replace it.
  const shops = [...inserts, ...orders.filter(o => o.review_status !== "rejected" && !o.txn_id)]
    .filter(o => o.kind === "order" && !isGatewayOnly(o.merchant_name) && o.source !== "razorpay");
  for (const o of gatewayLinks) {
    if (shops.some(s => Math.abs((s.card_paid_amount ?? s.total_amount ?? NaN) - (o.total_amount ?? NaN)) <= 0.75 && Math.abs(Date.parse(s.order_at) - Date.parse(o.order_at)) <= 86_400_000))
      notPurchases.push({ id: o.id, before: o, patch: { review_status: "rejected", txn_id: null } });
  }
  return { inserts, updates, notPurchases };
}
