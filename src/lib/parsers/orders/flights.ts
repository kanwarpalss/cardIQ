// Flight confirmations: HDFC SmartBuy (layout since 2026), iShop, Axis Travel
// Edge and Yatra.
//
// The older SmartBuy layout still lives in smartbuy.ts. Each leg becomes one
// readable line, so the Spend drop-down says where, when and on which flight.
//
// The fare is not always what the card paid:
//   SmartBuy  "Total ₹ 5,000 Paid by Cash ₹ 5,000"   (points make these differ)
//   iShop     "Points Value ₹ 1000.00 Netpay ₹ 8000.00": the card paid the
//             net pay LESS the points, and nothing at all when points covered it.
//   Yatra     "You paid Payment Mode : CreditCard Rs. 5,000.00"

import { type OrderItem, type OrderSource, type ParsedOrder, decodeEntities, parseInrAmount } from "./types";

const MONEY = String.raw`(?:₹|Rs\.?|INR)\s*([\d,]+(?:\.\d{1,2})?)`;
const DAY = String.raw`(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun),\s*(\d{1,2})\s+([A-Z][a-z]{2})[a-z]*,?\s+(\d{4})`;
const AIRLINES = ["IndiGo", "Air India Express", "Air India", "Akasa Air", "SpiceJet", "Vistara", "Alliance Air", "Star Air"];
/** The fare type or a heading often runs into the name, so look for known ones. */
const airline = (near: string): string => {
  const name = AIRLINES.find(a => near.toLowerCase().includes(a.toLowerCase()));
  return name ? `${name} ` : "";
};

const money = (label: string, text: string): number | undefined => {
  const raw = new RegExp(label + String.raw`\s*:?\s*` + MONEY, "i").exec(text)?.[1];
  const value = raw ? parseInrAmount(raw) : NaN;
  return Number.isFinite(value) ? value : undefined;
};
const date = (d: string, m: string, y: string) => `${parseInt(d, 10)} ${m} ${y}`;
const line = (from: string, to: string, ...rest: Array<string | undefined>): OrderItem =>
  ({ name: [`Flight: ${from} → ${to}`, ...rest].filter(Boolean).join(" · ") });

/** `total` is the fare; the card portion is kept apart only when it differs. */
function booking(source: OrderSource, merchant_name: string, order_ref: string | undefined, total: number | undefined, card: number | undefined, items: OrderItem[]): ParsedOrder | null {
  if (!items.length || total == null || !(total > 0) || (card != null && (card < 0 || card > total))) return null;
  return { source, kind: "order", order_ref, merchant_name, total_amount: total,
    ...(card != null && card !== total ? { card_paid_amount: card } : {}), items };
}

export function parseSmartbuyFlight(text: string): ParsedOrder | null {
  if (!/flight\s+booking\s+via\s+.{2,40}?\s+is\s+Successful/is.test(text)) return null;
  const leg = new RegExp(String.raw`\b(?:Departure|Return|Onward)\s+Flight\s+([A-Z][A-Za-z .]{1,40}?)\s+to\s+([A-Z][A-Za-z .]{1,40}?)\s*\|\s*${DAY}\s+\d{2}:\d{2}\s*\|(.{0,80}?)\b([0-9A-Z]{2})\s*-\s*(\d{2,5})\s+PNR\s+Number\s+([A-Z0-9]{5,7})\b`, "gs");
  const passenger = /Travel(?:l)?er\s+Details.*?\b((?:Mr|Mrs|Ms|Miss|Mstr|Dr)\.?\s+[A-Za-z .]{2,60}?)\s*\((?:ADT|CHD)\)/is.exec(text)?.[1];
  const items = [...text.matchAll(leg)].map(m => {
    return line(m[1], m[2], date(m[3], m[4], m[5]), `${airline(m[6])}${m[7]}-${m[8]}`, passenger?.replace(/\s+/g, " ").trim(), `PNR ${m[9]}`);
  });
  const paid = money(String.raw`Paid\s+by\s+(?:Cash|card)`, text);
  const fares = [...text.matchAll(new RegExp(String.raw`(?<!Base\s)\bTotal\s*` + MONEY, "gi"))].map(m => parseInrAmount(m[1]));
  const total = fares.at(-1) ?? paid;
  return booking("smartbuy", "SmartBuy Flight", /Booking\s+ID\s*:\s*(\d{6,})/i.exec(text)?.[1], total, paid, items);
}

export function parseIshopFlight(subject: string, text: string): ParsedOrder | null {
  if (!/Flight\s+Booking\s+with\s+iShop\s+is\s+Successful/i.test(subject)) return null;
  const sectors = text.split(/\bSector\s*-\s*\d+\s+/i).slice(1);
  const city = (code: string) => {
    const name = new RegExp(String.raw`\d{2}:\d{2}\s+${code}\s+([A-Z][A-Za-z]+(?:\s[A-Z][a-z]+)?)(?=\s+Terminal|\s*-|\s+Note|\s+\d)`).exec(text)?.[1];
    return name ? `${name} (${code})` : code;
  };
  const items = sectors.flatMap(part => {
    const m = /^\s*(.{2,50}?)\s*([0-9A-Z]{2})\s*-\s*(\d{2,5})\s+([A-Z]{3})\s+([A-Z]{3})\s+Class\b/s.exec(part);
    if (!m) return [];
    const when = new RegExp(DAY).exec(part);
    const pnr = /Airline\s+PNR\s+([A-Z0-9]{5,7})\b/.exec(part)?.[1];
    return [line(city(m[4]), city(m[5]), when ? date(when[1], when[2], when[3]) : undefined, `${m[1].trim()} ${m[2]}-${m[3]}`, pnr && `PNR ${pnr}`)];
  });
  const net = money("Netpay", text) ?? money(String.raw`Amount\s+Paid`, text);
  const points = money(String.raw`Points\s+Value`, text) ?? 0;
  const card = net == null ? undefined : Math.round((net - points) * 100) / 100;
  return booking("ishop", "iShop Flight", /iShop\s+Order\s+ID\s+([A-Z0-9]{8,})/i.exec(text)?.[1], net, card, items);
}

/** Sends "… booking is pending", then "You have successfully booked …", with the
 *  same reference number, so dedup keeps one. */
export function parseTravelEdgeFlight(subject: string, text: string): ParsedOrder | null {
  const order_ref = /Booking\s+Reference\s+No\.?\s*([A-Z0-9]{8,})\s*:\s*(?:Your\s+flight\s+ticket\s+booking\s+is\s+pending|You\s+have\s+successfully\s+booked)/i.exec(subject)?.[1];
  if (!order_ref) return null;
  const time = String.raw`\d{2}:\d{2}\s+[A-Z][a-z]{2},\s*(\d{1,2})\s+([A-Z][a-z]{2})\s+'(\d{2})\s+([A-Z][A-Za-z .]{1,40}?)\s+([A-Z]{3}),`;
  const leg = new RegExp(String.raw`([A-Z][A-Za-z ]{2,30}?)\s*\|\s*([0-9A-Z]{2})\s*-\s*(\d{2,5})\b.{0,600}?${time}.{0,900}?${time}`, "gs");
  const items = [...text.matchAll(leg)].map(m => line(`${m[7]} (${m[8]})`, `${m[12]} (${m[13]})`, date(m[4], m[5], `20${m[6]}`), `${airline(m[1])}${m[2]}-${m[3]}`));
  return booking("traveledge", "Axis Travel Edge", order_ref, money(String.raw`Total\s+Amount\s+Paid`, text), undefined, items);
}

export function parseYatraFlight(text: string): ParsedOrder | null {
  if (!/flight\s+booking\s+is\s+confirmed/i.test(text)) return null;
  const details = text.slice(Math.max(0, text.search(/Flight\s+Details/i)));
  const stop = String.raw`([A-Z][A-Za-z ]{1,30}?)\s+${DAY}\s*\|\s*\d{2}:\d{2}`;
  const leg = new RegExp(String.raw`([0-9A-Z]{2})\s*-\s*(\d{2,5})\s+${stop}\s+${stop}`, "g");
  const items = [...details.matchAll(leg)].map(m => {
    const near = details.slice(Math.max(0, m.index - 24), m.index);
    const pnr = /Airline\s+PNR\s+([A-Z0-9]{5,7})\b/.exec(details.slice(m.index))?.[1];
    return line(m[3], m[7], date(m[4], m[5], m[6]), `${airline(near)}${m[1]}-${m[2]}`, pnr && `PNR ${pnr}`);
  });
  const raw = new RegExp(String.raw`You\s+paid\s+(?:Payment\s+Mode\s*:\s*[A-Za-z ]{2,24}?\s+)?` + MONEY, "i").exec(text)?.[1];
  return booking("generic", "Yatra", /Booking\s+Reference\s+Number\s*-?\s*([A-Z0-9]{6,})/i.exec(text)?.[1], raw ? parseInrAmount(raw) : undefined, undefined, items.map(i => ({ ...i, name: decodeEntities(i.name) })));
}
