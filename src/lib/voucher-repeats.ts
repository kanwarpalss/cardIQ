// One voucher code is one voucher, however many emails mention it.
//
// Gyftr and iShop sometimes send the same confirmation twice, and a support
// thread quotes the original in every reply. Rows are keyed by email plus code,
// so each of those emails used to add the same voucher again: the wallet showed
// it several times and the balance maths thought there was more money to spend.

export type RepeatableVoucher = { id: string; code?: string | null; brand_key: string; face_value: number | string; purchased_at: string };

/** Brand and value are part of the key, so a clash between two issuers' codes
 *  can never hide real money. No code means nothing to compare: never a repeat. */
export function voucherKey(v: { code?: string | null; brand_key: string; face_value: number | string }): string | null {
  const code = v.code?.trim().toUpperCase();
  return code ? `${v.brand_key}|${Number(v.face_value)}|${code}` : null;
}

/** Has an email at least as old already saved this voucher? A later one doesn't
 *  count: mail is often read newest first, and the original must still be saved. */
export function isRepeat(
  row: Omit<RepeatableVoucher, "id">, saved: Omit<RepeatableVoucher, "id">[],
): boolean {
  const key = voucherKey(row);
  return !!key && saved.some(other => voucherKey(other) === key && Date.parse(other.purchased_at) <= Date.parse(row.purchased_at));
}

/** Keep each voucher's first email, the one from the day it was bought. */
export function withoutRepeats<T extends RepeatableVoucher>(rows: T[]): T[] {
  const first = new Map<string, T>();
  for (const row of rows) {
    const key = voucherKey(row);
    if (!key) continue;
    const kept = first.get(key);
    if (!kept || Date.parse(row.purchased_at) < Date.parse(kept.purchased_at) ||
        Date.parse(row.purchased_at) === Date.parse(kept.purchased_at) && row.id < kept.id) first.set(key, row);
  }
  return rows.filter(row => {
    const key = voucherKey(row);
    return !key || first.get(key) === row;
  });
}
