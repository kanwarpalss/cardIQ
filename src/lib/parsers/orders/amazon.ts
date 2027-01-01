// Amazon India email parser.
//
// What Amazon India sends (checked against real mail, 2027-01-01):
//   • auto-confirm@amazon.in      "Ordered: “<item>…” and 2 more items"
//     One mail per CHECKOUT. A checkout can hold several orders, each with its
//     own number and total, and the card is charged ONE amount for all of them:
//       Order # 406-… / * <item> / Quantity: 2 / 200 INR / Total / 400 INR
//     The price is for one unit. "Total 0 INR" under a priced item means a gift
//     card or Amazon Pay balance covered that order, not that it was free.
//   • digital-no-reply@amazon.in  "Amazon.in order of <title>." (Kindle, Prime)
//   • order-update@amazon.in      "Your Amazon Fresh/Now order … has been received"
//     has a total and no items; its "Delivered:" mails have no amount at all.
//   • payments-messages@amazon.in "Refund on order 404-…"
//
// Amazon's official Order History CSV still covers older purchases. Fulfilment
// mail (shipped, delivered, returns) is never a purchase and stays ignored.

import { ORDER_REF_SEPARATOR, type OrderItem, type ParsedOrder, decodeEntities, parseInrAmount } from "./types";

// Amount and order ref are matched SEPARATELY: a short/odd order number must
// never take the refund amount down with it (boundary-prover finding).
const REFUND_AMOUNT_RE = /refund\s+for\s+₹\s*([\d,]+(?:\.\d{1,2})?)\s+has\s+been\s+processed/i;
const REFUND_REF_RE    = /Order\s*#?\s*(\d[\d-]{5,})/i;

const AMOUNT = String.raw`(?:₹|Rs\.?|INR)?\s*([\d,]+(?:\.\d{1,2})?)\s*(?:INR)?`;
const ORDER_HEAD_RE = /Order\s*#\s*:?\s*((?:\d{3}|D\d{2})-\d{7}-\d{7})/g;
const ITEM_RE = new RegExp(String.raw`(?:^|\s)\*\s+(.{2,400}?)\s+Quantity\s*:\s*(\d{1,3})\s+${AMOUNT}`, "gs");
const ORDER_TOTAL_RE = new RegExp(String.raw`(?:^|\s)(?:Order\s+)?Total\s*:?\s+${AMOUNT}(?=\s|$)`, "i");

const paise = (n: number) => Math.round(n * 100);

/** "Ordered:" mail → one purchase for the whole checkout. */
function parseCheckout(text: string): ParsedOrder | null {
  const heads = [...text.matchAll(ORDER_HEAD_RE)];
  if (!heads.length) return null;
  const refs: string[] = [], items: OrderItem[] = [];
  let value = 0, charged = 0;
  for (const [i, head] of heads.entries()) {
    const block = text.slice(head.index + head[0].length, heads[i + 1]?.index ?? text.length);
    const total = ORDER_TOTAL_RE.exec(block);
    // Half a checkout would state an amount the card was never charged.
    if (!total) return null;
    let goods = 0;
    for (const m of block.slice(0, total.index).matchAll(ITEM_RE)) {
      const qty = parseInt(m[2], 10), price = paise(parseInrAmount(m[3])) * qty;
      goods += price;
      items.push({ name: decodeEntities(m[1]), qty, ...(price > 0 ? { price: price / 100 } : {}) });
    }
    const paid = paise(parseInrAmount(total[1]));
    charged += paid;
    value += paid || goods;
    if (!refs.includes(head[1])) refs.push(head[1]);
  }
  if (!items.length || !(value > 0)) return null;
  return {
    source: "amazon", kind: "order", order_ref: refs.join(ORDER_REF_SEPARATOR), merchant_name: "Amazon",
    total_amount: value / 100,
    ...(charged !== value ? { card_paid_amount: charged / 100 } : {}),
    items,
  };
}

/** Kindle books, Prime and other digital goods. */
function parseDigital(subject: string, text: string): ParsedOrder | null {
  const order_ref = /Order\s*#\s*:?\s*(D\d{2}-\d{7}-\d{7})/i.exec(text)?.[1];
  const refund = /processed\s+your\s+refund\s+for\s+₹\s*([\d,]+(?:\.\d{1,2})?)/i.exec(text);
  if (refund) {
    const name = /Item\(s\)\s+Returned\s*:\s*(.{2,200}?)\s+Sold\s+by\b/is.exec(text)?.[1];
    return { source: "amazon", kind: "refund", order_ref, merchant_name: "Amazon",
      total_amount: parseInrAmount(refund[1]), items: name ? [{ name: decodeEntities(name) }] : [] };
  }
  const title = /^\s*Amazon\.in\s+order\s+of\s+(.+?)\.?\s*$/i.exec(subject)?.[1];
  const total = /Grand\s+Total\s*:?\s*\*?\s*₹\s*([\d,]+(?:\.\d{1,2})?)/i.exec(text);
  if (!title || !total) return null;
  const total_amount = parseInrAmount(total[1]);
  return { source: "amazon", kind: "order", order_ref, merchant_name: "Amazon", total_amount,
    items: [{ name: decodeEntities(title) }] };
}

export function parseAmazonOrder(subject: string, text: string, _html: string): ParsedOrder | null {
  const refundAmount = REFUND_AMOUNT_RE.exec(text);
  if (refundAmount) {
    return {
      source: "amazon",
      kind: "refund",
      order_ref: REFUND_REF_RE.exec(text)?.[1],
      total_amount: parseFloat(refundAmount[1].replace(/,/g, "")),
      items: [],
    };
  }
  if (/^\s*Ordered\s*:/i.test(subject)) return parseCheckout(text);

  const quick = /^\s*Your\s+(Amazon\s+(?:Fresh|Now))\s+order\b.*\bhas\s+been\s+received/i.exec(subject);
  if (quick) {
    const total = /Order\s+total\s*:\s*(?:₹|Rs\.?|INR)\s*([\d,]+(?:\.\d{1,2})?)/i.exec(text);
    if (!total) return null;
    return { source: "amazon", kind: "order", order_ref: /\b(\d{3}-\d{7}-\d{7})\b/.exec(text)?.[1],
      merchant_name: quick[1].replace(/\s+/g, " "), total_amount: parseInrAmount(total[1]), items: [] };
  }
  return parseDigital(subject, text);
}
