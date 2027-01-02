import { diningBillingPlatform, isGatewayOnly, receiptDisplayName } from "../../order-merchant";
import { decodeEntities, parseInrAmount, type OrderSource, type ParsedOrder } from "./types";

const MONEY = String.raw`(?:₹|Rs\.?|INR)\s*((?:\d{1,3}(?:,\d{2,3})*,\d{3}|\d+)(?:\.\d{1,2})?)(?![\d,]|\.\d)`;
const EAZY_SUBJECT = new RegExp(String.raw`^${MONEY}\s+paid\s+to\s+(.+?)\s+via\s+PayEazy[.!]?$`, "i");
const DISTRICT_SUBJECT = /^Your bill payment at (.+)$/i;
const YOU_PAID = new RegExp(String.raw`\bYou\s+Paid\s*:?\s*${MONEY}`, "i");
const CARD_PAID = new RegExp(String.raw`\bvia\s+(?:(?:credit|debit)\s+)?card\s*:?\s*${MONEY}`, "i");
const TXN_REF = /\bTransaction\s+(?:ID|Ref(?:erence)?)\s*:?\s*([\w-]{4,})\b/i;
const FAILURE = /\b(?:payment|transaction)\s+(?:failed|declined|unsuccessful|cancelled|pending|refunded)\b/i;
const DINEOUT_SUBJECT = /^\s*(?:your\s+)?(?:swiggy\s+)?dineout\s+payment\b/i;
const DINEOUT_LABEL = /^(?:swiggy\s+)?dine\s*out(?:\s+payments?)?$/i;
const BILL_SUMMARY_PREFIX = "Restaurant bill at ";

export function diningPlatformPayee(value: string): string | undefined {
  return DINEOUT_LABEL.test(value.trim()) ? "dineout" : diningBillingPlatform(value);
}

export function restaurantName(value: string): string | undefined {
  const name = receiptDisplayName(decodeEntities(value));
  if (!name || !/\p{L}/u.test(name) || name.length > 140 || diningPlatformPayee(name) ||
      /^(?:swiggy|zomato)$/i.test(name) || isGatewayOnly(name)) return;
  return name;
}

export function isDineoutPaymentSubject(subject: string): boolean {
  return DINEOUT_SUBJECT.test(subject);
}

export function isDiningReceiptSubject(subject: string): boolean {
  const text = decodeEntities(subject);
  return isDineoutPaymentSubject(text) || DISTRICT_SUBJECT.test(text) || EAZY_SUBJECT.test(text);
}

export function restaurantBillSource(source: string, subject: string): string | undefined {
  if (source === "eazydiner" || source === "district") return source;
  if (source === "swiggy" && isDineoutPaymentSubject(subject)) return "dineout";
  if (source === "zomato" && DISTRICT_SUBJECT.test(decodeEntities(subject))) return source;
}

/** The subject names the restaurant on these three platform receipt templates. */
export function restaurantFromSubject(source: string, subject: string): string | undefined {
  const text = decodeEntities(subject);
  if (source === "eazydiner") return restaurantName(EAZY_SUBJECT.exec(text)?.[2] ?? "");
  if (source === "district" || source === "zomato") return restaurantName(DISTRICT_SUBJECT.exec(text)?.[1] ?? "");
}

export function isDiningBillSummary(name: string): boolean {
  return name.startsWith(BILL_SUMMARY_PREFIX);
}

export function parseEazyDinerOrder(subject: string, text: string): ParsedOrder | null {
  const merchant = restaurantFromSubject("eazydiner", subject);
  if (!merchant || FAILURE.test(text)) return null;
  // The subject amount is higher than the card payment on discounted bills.
  const paid = YOU_PAID.exec(text)?.[1];
  if (!paid) return null;
  const amount = parseInrAmount(paid);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return { source: "eazydiner", kind: "order", merchant_name: merchant, total_amount: amount,
    order_ref: TXN_REF.exec(text)?.[1], items: [] };
}

export function parseDistrictOrder(subject: string, text: string): ParsedOrder | null {
  const merchant = restaurantFromSubject("district", subject);
  if (!merchant || FAILURE.test(text) || !/\bpayment\s+success(?:ful)?\b/i.test(text)) return null;
  const paid = YOU_PAID.exec(text)?.[1];
  if (!paid) return null;
  const amount = parseInrAmount(paid);
  const paidByCard = CARD_PAID.exec(text)?.[1];
  const cardAmount = paidByCard != null ? parseInrAmount(paidByCard) : /\bvia\s+(?:UPI|net\s*banking)\b/i.test(text) ? 0 : undefined;
  if (!Number.isFinite(amount) || amount <= 0 || (cardAmount != null && (!Number.isFinite(cardAmount) || cardAmount > amount))) return null;
  return { source: "district", kind: "order", merchant_name: merchant, total_amount: amount,
    card_paid_amount: cardAmount, order_ref: TXN_REF.exec(text)?.[1], items: [] };
}

// Swiggy Dineout and Zomato bills. Unlike the two above they are charged under
// the app's usual billing name, so they stay with the "swiggy"/"zomato" source.
const paise = (n: number) => Math.round(n * 100);

/** One line for the drop-down: the bill before any discount, when it differs. */
function bill(source: OrderSource, merchant: string, paid: number, full: number | undefined, order_ref: string | undefined, split: Partial<ParsedOrder> = {}): ParsedOrder {
  return {
    source, kind: "order", order_ref, merchant_name: merchant, total_amount: paid,
    ...split,
    items: [{ name: `${BILL_SUMMARY_PREFIX}${merchant}`, ...(full != null && full >= paid ? { price: full } : { price: paid }) }],
  };
}

/** "via Bank ₹X via Zomato Money ₹Y". Only a split that adds up is believed. */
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
  if (!isDineoutPaymentSubject(subject) || /refund|fail|cancel/i.test(subject)) return null;
  const done = new RegExp(String.raw`payment\s+of\s+` + MONEY + String.raw`\s+at\s+(.{2,100}?)\s+(?:is|was)\s+(?:successful|completed)`, "is").exec(text);
  if (!done) return null;
  const paid = parseInrAmount(done[1]);
  const merchant = restaurantName(done[2]);
  return merchant && paid > 0 ? bill("swiggy", merchant, paid, undefined, /Order\s+ID\s*:\s*(\d{6,})/i.exec(text)?.[1]) : null;
}

const amount = (label: string, text: string): number | undefined => {
  const raw = new RegExp(label + String.raw`\s*` + MONEY, "i").exec(text)?.[1];
  return raw ? parseInrAmount(raw) || undefined : undefined;
};

export function parseZomatoBill(subject: string, text: string): ParsedOrder | null {
  const where = restaurantFromSubject("zomato", subject);
  const paid = amount(String.raw`Total\s+Amount\s+Paid`, text) ?? amount(String.raw`You\s+paid\s*:?`, text);
  if (!where || !paid || FAILURE.test(text)) return null;
  return bill("zomato", where, paid, amount(String.raw`Bill\s+amount`, text), TXN_REF.exec(text)?.[1], paidVia(text, paid));
}
