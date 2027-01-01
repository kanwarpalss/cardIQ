// Restaurant bills paid through an app: Swiggy Dineout, Zomato, District and
// EazyDiner. They share one shape: a bill, a discount, what was paid, and
// sometimes how the payment was split between a card and app money.
//
// What the card was charged is the figure that matters. Each app words it
// differently, and EazyDiner's subject even quotes a different amount (the bill
// passed to the restaurant, before the coupon):
//   Swiggy Dineout  "Your Dineout payment of INR 2000 at X is successful"
//   Zomato          "Total Amount Paid ₹900 via Bank ₹500 via Zomato Money ₹400"
//   District        "Total Amount Paid ₹3,000 Via card ₹2,900 via District money ₹100"
//   EazyDiner       "Restaurant Bill: ₹ 800 … You Paid: ₹ 600 Paid To Restaurant ₹ 800"

import { type OrderSource, type ParsedOrder, decodeEntities, parseInrAmount } from "./types";

const MONEY = String.raw`(?:₹|Rs\.?|INR)\s*([\d,]+(?:\.\d{1,2})?)`;
const amount = (re: string, text: string): number | undefined => {
  const raw = new RegExp(re + String.raw`\s*` + MONEY, "i").exec(text)?.[1];
  const value = raw ? parseInrAmount(raw) : NaN;
  return Number.isFinite(value) && value > 0 ? value : undefined;
};
const paise = (n: number) => Math.round(n * 100);

/** One line for the drop-down: the bill before any discount, when it differs. */
function bill(source: OrderSource, merchant: string, paid: number, full: number | undefined, order_ref: string | undefined, split: Partial<ParsedOrder> = {}): ParsedOrder {
  const merchant_name = decodeEntities(merchant);
  return {
    source, kind: "order", order_ref, merchant_name, total_amount: paid,
    ...split,
    items: [{ name: `Restaurant bill at ${merchant_name}`, ...(full != null && full >= paid ? { price: full } : { price: paid }) }],
  };
}

/** "Via card ₹X via District money ₹Y". Only a split that adds up is believed. */
function paidVia(text: string, total: number): Partial<ParsedOrder> {
  const after = text.slice(text.search(/Total\s+Amount\s+Paid/i));
  const parts = [...after.matchAll(new RegExp(String.raw`\bvia\s+([A-Za-z][A-Za-z ]{1,24}?)\s*` + MONEY, "gi"))]
    .map(m => ({ how: m[1].trim(), value: parseInrAmount(m[2]) }));
  const wallet = parts.filter(p => /\b(?:money|wallet|balance|credits?|gift\s*card|voucher)\b/i.test(p.how));
  const sum = (list: typeof parts) => list.reduce((n, p) => n + paise(p.value), 0);
  if (!wallet.length || sum(parts) !== paise(total)) return {};
  return {
    card_paid_amount: (sum(parts) - sum(wallet)) / 100,
    voucher_paid_amount: sum(wallet) / 100,
    voucher_brand: wallet[0].how,
  };
}

export function parseSwiggyDineout(subject: string, text: string): ParsedOrder | null {
  if (!/dineout\s+payment/i.test(subject) || /refund|fail|cancel/i.test(subject)) return null;
  const done = new RegExp(String.raw`payment\s+of\s+` + MONEY + String.raw`\s+at\s+(.{2,100}?)\s+(?:is|was)\s+(?:successful|completed)`, "is").exec(text);
  if (!done) return null;
  const paid = parseInrAmount(done[1]);
  return paid > 0 ? bill("swiggy", done[2], paid, undefined, /Order\s+ID\s*:\s*(\d{6,})/i.exec(text)?.[1]) : null;
}

/** Zomato and District send the same "Your bill payment at X" mail. */
export function parseDistrictBill(source: OrderSource, subject: string, text: string): ParsedOrder | null {
  const where = /^\s*Your\s+bill\s+payment\s+at\s+(.+?)\s*$/i.exec(subject)?.[1];
  if (!where) return null;
  const paid = amount(String.raw`Total\s+Amount\s+Paid`, text) ?? amount(String.raw`You\s+paid\s*:?`, text);
  if (!paid) return null;
  return bill(source, where, paid, amount(String.raw`Bill\s+amount`, text), /Transaction\s+ID\s*:?\s*([A-Za-z0-9]{6,})/i.exec(text)?.[1], paidVia(text, paid));
}

export function parseEazyDiner(subject: string, text: string): ParsedOrder | null {
  // booking@ also sends a fee invoice for the same meal. That is not a second bill.
  const where = /\bpaid\s+to\s+(.+?)\s+via\s+PayEazy/i.exec(subject)?.[1] ?? /\bpaid\s+to\s+(.{2,100}?)\s+via\s+PayEazy/is.exec(text)?.[1];
  if (!where) return null;
  const stated = new RegExp(MONEY + String.raw`\s+paid\s+to\b`, "i").exec(`${subject}\n${text}`)?.[1];
  const paid = amount(String.raw`You\s+Paid\s*:?`, text) ?? (stated ? parseInrAmount(stated) : undefined);
  if (!paid) return null;
  return bill("eazydiner", where, paid, amount(String.raw`Restaurant\s+Bill\s*:?`, text), /TRANSACTION\s+ID\s*:?\s*([A-Za-z0-9]{6,})/i.exec(text)?.[1]);
}
