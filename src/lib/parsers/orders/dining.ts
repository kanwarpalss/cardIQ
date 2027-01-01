import { diningBillingPlatform, isGatewayOnly } from "../../order-merchant";
import { decodeEntities, parseInrAmount, type ParsedOrder } from "./types";

const MONEY = String.raw`(?:₹|Rs\.?|INR)\s*((?:\d{1,3}(?:,\d{2,3})*,\d{3}|\d+)(?:\.\d{1,2})?)(?![\d,]|\.\d)`;
const EAZY_SUBJECT = new RegExp(String.raw`^${MONEY}\s+paid\s+to\s+(.+?)\s+via\s+PayEazy[.!]?$`, "i");
const DISTRICT_SUBJECT = /^Your bill payment at (.+)$/i;
const YOU_PAID = new RegExp(String.raw`\bYou\s+Paid\s*:?\s*${MONEY}`, "i");
const CARD_PAID = new RegExp(String.raw`\bvia\s+(?:(?:credit|debit)\s+)?card\s*:?\s*${MONEY}`, "i");
const TXN_REF = /\bTransaction\s+(?:ID|Ref(?:erence)?)\s*:?\s*([\w-]{4,})\b/i;
const FAILURE = /\b(?:payment|transaction)\s+(?:failed|declined|unsuccessful|cancelled|pending|refunded)\b/i;

function restaurantName(value: string): string | undefined {
  const name = decodeEntities(value);
  if (!/[\p{L}]/u.test(name) || name.length > 140 || diningBillingPlatform(name) || isGatewayOnly(name)) return;
  return name;
}

export function parseEazyDinerOrder(subject: string, text: string): ParsedOrder | null {
  const receipt = EAZY_SUBJECT.exec(decodeEntities(subject));
  if (!receipt || FAILURE.test(text)) return null;
  const merchant = restaurantName(receipt[2]);
  // The subject amount is higher than the card payment on discounted bills.
  const paid = YOU_PAID.exec(text)?.[1];
  if (!merchant || !paid) return null;
  const amount = parseInrAmount(paid);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return { source: "eazydiner", kind: "order", merchant_name: merchant, total_amount: amount,
    order_ref: TXN_REF.exec(text)?.[1], items: [] };
}

export function parseDistrictOrder(subject: string, text: string): ParsedOrder | null {
  const receipt = DISTRICT_SUBJECT.exec(decodeEntities(subject));
  if (!receipt || FAILURE.test(text) || !/\bpayment\s+success(?:ful)?\b/i.test(text)) return null;
  const merchant = restaurantName(receipt[1]);
  const paid = YOU_PAID.exec(text)?.[1];
  if (!merchant || !paid) return null;
  const amount = parseInrAmount(paid);
  const paidByCard = CARD_PAID.exec(text)?.[1];
  const cardAmount = paidByCard != null ? parseInrAmount(paidByCard) : /\bvia\s+(?:UPI|net\s*banking)\b/i.test(text) ? 0 : undefined;
  if (!Number.isFinite(amount) || amount <= 0 || (cardAmount != null && (!Number.isFinite(cardAmount) || cardAmount > amount))) return null;
  return { source: "district", kind: "order", merchant_name: merchant, total_amount: amount,
    card_paid_amount: cardAmount, order_ref: TXN_REF.exec(text)?.[1], items: [] };
}
