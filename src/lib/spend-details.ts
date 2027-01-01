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
  order: { source: string; items: readonly unknown[] } | undefined,
  voucherGroups: readonly GroupedVoucherSpendDetail[]
): boolean {
  return hasSpendReceiptDetails(order) || voucherGroups.length > 0;
}

export function hasSpendReceiptDetails(order: { source: string; items: readonly unknown[] } | undefined): boolean {
  return !!order && (Boolean(order.items?.length) || isDiningSource(order.source));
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
