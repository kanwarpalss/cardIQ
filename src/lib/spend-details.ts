import { isConfirmedPurchase } from "./review-queue";
import { isDiningSource } from "./order-merchant";

export type VoucherSpendDetail = {
  brand: string;
  face_value: number;
};

export type GroupedVoucherSpendDetail = {
  brand: string;
  faceValue: number;
  quantity: number;
  total: number;
};

/** Normalize voucher rows for the same expandable detail panel as order items. */
export function groupVoucherSpendDetails(
  vouchers: readonly VoucherSpendDetail[] | null | undefined
): GroupedVoucherSpendDetail[] {
  const grouped = new Map<string, GroupedVoucherSpendDetail>();
  for (const voucher of vouchers ?? []) {
    const brand = voucher.brand.trim();
    const faceValue = Number(voucher.face_value);
    if (!brand || !Number.isFinite(faceValue) || faceValue <= 0) continue;

    const key = `${brand.toLocaleLowerCase("en-IN")}\u0000${faceValue}`;
    const existing = grouped.get(key);
    if (existing) {
      existing.quantity++;
      existing.total += faceValue;
    } else {
      grouped.set(key, { brand, faceValue, quantity: 1, total: faceValue });
    }
  }
  return [...grouped.values()];
}

export function hasExpandableSpendDetails(
  order: ReceiptDetail | undefined,
  voucherGroups: readonly GroupedVoucherSpendDetail[]
): boolean {
  return hasSpendReceiptDetails(order) || voucherGroups.length > 0;
}

type ReceiptDetail = { source: string; items: readonly unknown[]; merchant_name?: string | null; order_ref?: string | null };

/** A receipt without items still says which shop and order the charge was for. */
export function hasSpendReceiptDetails(order: ReceiptDetail | undefined): boolean {
  return !!order && Boolean(order.items?.length || isDiningSource(order.source) || order.merchant_name || order.order_ref);
}

/** Is the receipt's total news? Not when it is the charge itself and the listed
 *  prices add up to it. A discount or a voucher makes it worth a line. */
export function shouldShowOrderTotal(
  order: { total_amount: number | string | null; items: readonly { qty?: number | null; price?: number | null }[] }, charged: number,
): boolean {
  if (order.total_amount == null) return false;
  const total = Number(order.total_amount);
  const is = (n: number) => Math.abs(total - n) <= 0.75;
  if (!is(charged)) return true;
  const priced = order.items.filter(i => i.price != null);
  return priced.length > 0 && !is(priced.reduce((sum, i) => sum + i.price!, 0)) && !is(priced.reduce((sum, i) => sum + i.price! * (i.qty ?? 1), 0));
}

export function confirmedPurchasesByTxn<T extends Parameters<typeof isConfirmedPurchase>[0] & { txn_id: string | null }>(
  orders: readonly T[],
): Map<string, T> {
  const purchases = new Map<string, T>();
  const seen = new Set<string>();
  for (const order of orders) {
    const id = order.txn_id;
    if (!id) continue;
    if (seen.has(id)) purchases.delete(id);
    else if (isConfirmedPurchase(order)) purchases.set(id, order);
    seen.add(id);
  }
  return purchases;
}
