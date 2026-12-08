/** A blank portion means “the remainder”, never an unknown full-card charge. */
export function paymentPortions(total: number | null, voucher: number | null, card: number | null) {
  if ([total, voucher, card].some(n => n != null && (!Number.isFinite(n) || n < 0))) throw new Error("Enter valid, non-negative payment amounts.");
  if (total == null || total <= 0) throw new Error("An order total is needed before verifying its payment.");
  const v = voucher ?? Math.max(0, total - (card ?? 0));
  const c = card ?? Math.max(0, total - (voucher ?? 0));
  if (Math.abs(v + c - total) > 0.01) throw new Error("The card and voucher amounts must add up to the order total.");
  return { voucher: Math.round(v * 100) / 100, card: Math.round(c * 100) / 100 };
}
