// Small single-layout receipts: phone bills, film tickets and gifts.

import { type OrderItem, type ParsedOrder, decodeEntities, parseInrAmount } from "./types";

const MONEY = String.raw`(?:₹|Rs\.?|INR)\s*([\d,]+(?:\.\d+)?)`;
const positive = (raw: string | undefined): number | undefined => {
  const value = raw ? Math.round(parseInrAmount(raw) * 100) / 100 : NaN;
  return Number.isFinite(value) && value > 0 ? value : undefined;
};
const find = (re: string, text: string) => positive(new RegExp(re, "is").exec(text)?.[1]);

export function parseAirtel(subject: string, text: string): ParsedOrder | null {
  if (!/Airtel\s+payment\s+receipt/i.test(subject)) return null;
  const paid = new RegExp(String.raw`received\s+a\s+payment\s+of\s+` + MONEY + String.raw`\s+for\s+your\s+(.{2,60}?)\s*(?:\||\.|$)`, "is").exec(text);
  const total = positive(paid?.[1]);
  if (!paid || !total) return null;
  const what = decodeEntities(paid[2]);
  return { source: "generic", kind: "order", merchant_name: "Airtel", total_amount: total,
    items: [{ name: `Airtel ${what.charAt(0).toLowerCase()}${what.slice(1)}`, price: total }] };
}

/** "Booking Confirmation For X". The offer line also reads "- ₹N Paid using". */
export function parseBookMyShow(subject: string, text: string): ParsedOrder | null {
  const show = /^\s*Booking\s+Confirmation\s+For\s+(.+?)\s*$/i.exec(subject)?.[1];
  const total = find(String.raw`Total\s+amount\s+paid\s*` + MONEY, text);
  if (!show || !total) return null;
  const name = decodeEntities(show);
  const block = /Category\s+Quantity\s+Price\s+(.+?)\s+Your\s+ticket\s+detail/is.exec(text)?.[1] ?? "";
  const items: OrderItem[] = [...block.matchAll(new RegExp(String.raw`(.{2,80}?)\s+(\d{1,3})\s+` + MONEY, "gs"))]
    .map(m => ({ name: `${name} · ${decodeEntities(m[1])}`, qty: parseInt(m[2], 10), price: positive(m[3]) }));
  return { source: "bookmyshow", kind: "order", order_ref: /BOOKING\s+ID\s*:?\s*([A-Z0-9]{5,})/i.exec(text)?.[1],
    merchant_name: "BookMyShow", total_amount: total, items: items.length ? items : [{ name }] };
}

export function parsePvr(subject: string, text: string): ParsedOrder | null {
  if (!/Ticket\s+Booking\s+Confirmation/i.test(subject)) return null;
  const total = find(String.raw`Total\s+Amount\s+Paid\s*:?\s*` + MONEY, text);
  if (!total) return null;
  const film = /Thank\s+you\s+for\s+choosing\s+PVR\s+Cinemas\s*(?:-->)?\s*([A-Z0-9].{1,90}?)\s*\((?:U|A|UA[^)]{0,6}|S)\)/s.exec(text)?.[1];
  const seats = /\b(\d{1,2})\s+Tickets?\b/i.exec(text)?.[1];
  return { source: "generic", kind: "order", order_ref: /Order\s+ID\s+(\d{6,})/i.exec(text)?.[1], merchant_name: "PVR Cinemas", total_amount: total,
    items: film ? [{ name: `Movie: ${decodeEntities(film)}`, ...(seats ? { qty: parseInt(seats, 10) } : {}) }] : [] };
}

/** IGP lists its labels first, then the amounts in the same order. The number of
 *  labels varies; "Paid by Customer(net)" and its amount always come last. */
export function parseIgp(subject: string, content: string): ParsedOrder | null {
  const text = content.replace(/\s+/g, " ");
  const order_ref = /^\s*Your\s+order\s+(\d{5,})\s+is\s+confirmed/i.exec(subject)?.[1];
  if (!order_ref) return null;
  const sums = new RegExp(String.raw`Order\s+Total\s*:(?:\s*[A-Za-z][A-Za-z ]{2,24}:){0,4}\s*Paid\s+by\s+Customer\s*\(net\)\s*:((?:\s*₹\s*[\d,]+(?:\.\d+)?){2,6})`, "i").exec(text);
  const total = positive([...(sums?.[1] ?? "").matchAll(/[\d,]+(?:\.\d+)?/g)].at(-1)?.[0]);
  if (!sums || !total) return null;
  const items: OrderItem[] = [...text.slice(0, sums.index).matchAll(/(?:\bPrice|₹\s*[\d,.]+)\s+(\S[^₹]{1,160}?)\s+Quantity\s*:\s*(\d{1,3})\s[^₹]{0,160}(?=₹\s*([\d,]+(?:\.\d+)?))/g)]
    .map(m => ({ name: decodeEntities(m[1].replace(/[\u200b-\u200d\ufeff]/g, "").replace(/^[\s\S]*\bPrice\s+/, "")), qty: parseInt(m[2], 10), price: positive(m[3]) }));
  return { source: "generic", kind: "order", order_ref, merchant_name: "IGP", total_amount: total, items };
}
