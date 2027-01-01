// Small single-layout receipts: phone bills, film tickets, rides and gifts.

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

/** Uber's trip receipt. Each payment row is a charge of its own (Uber can take a
 *  small difference weeks later), so the card part is the largest card row. */
export function parseUber(subject: string, content: string): ParsedOrder | null {
  if (!/^\s*Your\s+.{3,40}\s+trip\s+with\s+Uber\s*$/i.test(subject)) return null;
  const text = content.replace(/\[?https?:\/\/[^\s\]₹]+\]?/g, " ").replace(/\s+/g, " ");
  const total = find(String.raw`\bTotal\s*` + MONEY, text);
  const paidAt = text.search(/\bPayments\b/);
  if (!total || paidAt < 0) return null;
  const block = text.slice(paidAt + 8).split(/Visit the trip|Want to switch|Switch Payment|A temporary hold|Download/i)[0];
  const rows = [...block.matchAll(/([A-Za-z][A-Za-z .&-]{1,40}?)\s*(?:•+\s*\d{4})?\s*(?:\d{1,2}\/\d{1,2}\/\d{2},?\s+\d{1,2}:\d{2}\s*[ap]m)?\s*₹\s*([\d,]+(?:\.\d{1,2})?)(\s*Failed)?/gi)]
    .filter(m => !m[3]).map(m => ({ how: m[1].trim(), value: positive(m[2]) ?? 0 }));
  const sum = (list: typeof rows) => Math.round(list.reduce((n, r) => n + r.value, 0) * 100) / 100;
  const balance = rows.filter(r => /uber\s*(?:cash|money|one)|voucher|gift/i.test(r.how));
  const card = rows.filter(r => !balance.includes(r) && !/^cash$/i.test(r.how));
  const adds = rows.length > 0 && Math.abs(sum(rows) - total) < 0.02;
  const stops = [...text.matchAll(/\b\d{1,2}:\d{2}\s*[AP]M\s*([A-Z0-9][^|]{5,140}?),[^,]{2,60},\s*[A-Za-z .]+\d{6}\b/gi)].map(m => decodeEntities(m[1]).split(",").slice(0, 2).join(","));
  const distance = /([\d.]+)\s*kilomet(?:er|re)s?/i.exec(text)?.[1];
  return { source: "generic", kind: "order", merchant_name: "Uber", total_amount: total,
    ...(adds ? { card_paid_amount: Math.max(0, ...card.map(r => r.value)), voucher_paid_amount: sum(balance), ...(balance.length ? { voucher_brand: "Uber" } : {}) } : {}),
    items: [{ name: ["Ride", stops.length > 1 && `${stops[0]} → ${stops[1]}`, distance && `${distance} km`].filter(Boolean).join(" · "), price: total }] };
}

/** "Your Order for X has been successful". The rupee sign arrives as a dot. */
export function parseFlipkart(subject: string, content: string): ParsedOrder | null {
  const about = /^\s*Your\s+Order\s+for\s+(.+?)\s+has\s+been\s+successful/i.exec(subject)?.[1];
  if (!about) return null;
  const text = content.replace(/\s+/g, " ");
  const sign = String.raw`\s*(?:₹|Rs\.?|\.)?\s*`;
  const total = find(String.raw`Amount\s+Paid` + sign + String.raw`([\d,]+(?:\.\d{1,2})?)`, text);
  if (!total) return null;
  const row = new RegExp(String.raw`(?:click here|Shipping discount` + sign + String.raw`-?\s*[\d,]+|Qty:\s*\d+)\s+(\S.{3,220}?)\s+(?:₹|Rs\.?|\.)\s*([\d,]+(?:\.\d{1,2})?)\s+Delivery by\b.{0,200}?Qty:\s*(\d{1,3})`, "gi");
  const items: OrderItem[] = [...text.matchAll(row)].map(m => ({ name: decodeEntities(m[1]), qty: parseInt(m[3], 10), price: positive(m[2]) }));
  return { source: "generic", kind: "order", merchant_name: "Flipkart", total_amount: total,
    order_ref: /\b(OD\d{10,})\b/.exec(text)?.[1], items: items.length ? items : [{ name: decodeEntities(about) }] };
}
