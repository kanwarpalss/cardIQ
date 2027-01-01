// Generic order-confirmation parser — the any-merchant safety net.
//
// Runs only after the marketplace parsers (sender-gated) and the Shopify parser
// (signature-gated) decline. Deliberately strict so ordinary mail (newsletters,
// shipping-status pings, "order now!" promos) does NOT become a phantom order:
//   1. the email must carry an order-intent phrase, AND
//   2. a labelled total must be extractable.
// Both true → an order we can match on amount + time; otherwise null (recorded
// as seen, never stored). Items are left empty — arbitrary templates have no
// reliable item structure, and the match (merchant + total) is the point.

import { type ParsedOrder, type OrderItem, parseInrAmount, decodeEntities, merchantFromSender, isShippingStatusEmail, isInTransitStatusEmail } from "./types";
import { extractItemsGeneral, extractItemsFromMarkup } from "./item-extract";
import { stripHtml } from "../../gmail/strip";

const MONEY = String.raw`(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)`;

const ORDER_INTENT_RE =
  /order\s*(?:confirmation|confirmed|placed|summary|number|no\.?|id|#)|your\s+.{0,20}?\border\b|thank\s+you\s+for\s+(?:your\s+)?order|payment\s+(?:successful|received|confirmation)|amount\s+paid|tax\s+invoice|\breceipt\b|order\s+items/i;

const ORDER_REF_RE =
  /order\s*(?:number|no\.?|id|#)\s*[,:#]*\s*(?=[\w-]*\d)([A-Za-z0-9][\w-]{3,})/i;

const FAILED_PAYMENT_RE = /\bpayment\b.{0,20}\b(?:not\s+successful|unsuccessful|failed|declined)\b/i;
// DailyObjects puts the same reference after a middle dot on the confirmation,
// invoice and delivery email. Read that label before looser body matches.
const DOTTED_ORDER_REF_RE = /\border\s+(?:number|id)\s*·\s*([a-z0-9][\w-]{3,})\b/i;

// Total labels in priority order — most specific first so "Amount Paid"
// beats a bare "Total". Each is paired with a nearby money value.
//
// Every single-word label MUST be boundary-anchored: an unanchored /paid/
// matches the "paid" buried inside "PREPAID-DISCOUNT" and then captures the
// discount line's -₹10 instead of the real total (Pure Home #PHL130008, a
// ₹7,682 order mis-read as ₹10 — 2026-07-25 fix). \bpaid\b still catches
// "you paid" / "Paid ₹…" but never a substring of a larger word.
const TOTAL_LABELS = [
  /amount\s+paid/i,
  /grand\s+total/i,
  // "Total Due" is what was charged; "Total MRP" above it is the price before
  // the discount (Three Sixty, 2027-01-01).
  /total\s+due/i,
  /order\s+total/i,
  /total\s+payable/i,
  /net\s+payable/i,
  /(?:you\s+)?\bpaid\b/i,
  /total\s+amount/i,
  /(?<![a-z]|\bsub[\s-])total(?!\s+(?:excl|mrp|savings?|discount|items?))/i,
  /\bsub[\s-]total/i,
];

// Some merchants put the product name straight in the subject:
// "Your Order for DeckUp Bei 4-Door Engineered Wood…". Capture it as the item.
const SUBJECT_ITEM_RE = /(?:your\s+)?order\s+for\s+(.+?)\s*$/i;

// Many merchants render a line-item table: a header, then "<name> <qty> <price>"
// rows, then a totals footer. Catches Dominos, Printo, Supertails, etc.
const TABLE_HEADER_RE =
  /Item\s+Name\s+Quantity\s+Price|Items?\s+Qty\s+Price|Items?\s+QTY\s+COST|Item\s+Quantity\s+Price(?:\s+Total)?|Item\s+Price/i;
// Looser, so only when no real column heading exists: "Your items have been
// shipped" is a sentence, and it used to win over the table further down.
const TABLE_TITLE_RE = /Your\s+Items/i;
// "Item#: <name> Quantity: 1 … PRICE Rs. 5000" (Brooks Brothers).
const LABELLED_ROW_RE = /\bItem\s*#\s*:\s*(.{2,160}?)\s+Quantity\s*:\s*(\d{1,3})\b.{0,80}?\bPrice\s*:?\s*(?:Rs\.?|₹|INR)\s*([\d,]+(?:\.\d{1,2})?)/gis;
const TABLE_FOOTER_RE =
  /Sub\s*-?\s*Total|Payment\s+details|Payment\s+Summary|Grand\s+Total|Total\s+(?:MRP|Amount|Paid)|\bTotal\s*:|Not\s+seeing\s+everything/i;
// Price ₹/Rs-prefixed …
const ROW_CURRENCY_RE = /(.+?)\s+(\d{1,3})\s+(?:Rs\.?|₹)\s*([\d,]+(?:\.\d{1,2})?)/g;
// … or a bare decimal amount (Dominos: "Chicken … 1 500.00").
const ROW_DECIMAL_RE = /(.+?)\s+(\d{1,3})\s+([\d,]+\.\d{2})\b/g;
// Apparel Group / Bath & Body Works layout: "<name> QTY <n> ₹<price>", each row
// trailed by a "Form Size" variant footer. The literal "QTY" and the trailing
// "Form Size" never occur inside a product name, so they bound the row cleanly —
// unlike ROW_CURRENCY_RE, which would fold "QTY" into the name and mis-read qty.
const QTY_ROW_RE = /([^₹]*?)\s*QTY\s+(\d+)\s+(?:Rs\.?|₹|INR)\s*([\d,]+(?:\.\d{1,2})?)/gi;

/** Strip the "Form Size" variant separator that precedes each BBW item name. */
function cleanQtyName(raw: string): string {
  return decodeEntities(raw)
    .replace(/^(?:form\s+size|form|size)\s+/i, "")
    .replace(/^[\s·|,\-–—]+/, "")
    .trim();
}

/** Line items from a "<header> … <name> <qty> <price> … <footer>" table. */
function itemsFromTable(text: string): OrderItem[] {
  const labelled = [...text.replace(/\s+/g, " ").matchAll(LABELLED_ROW_RE)];
  if (labelled.length) return labelled.map(m => ({ name: decodeEntities(m[1]), qty: parseInt(m[2], 10), price: parseInrAmount(m[3]) }));
  const header = TABLE_HEADER_RE.test(text) ? TABLE_HEADER_RE : TABLE_TITLE_RE;
  const hAt = text.search(header);
  if (hAt < 0) return [];
  const afterHeader = text.slice(hAt).replace(header, "");
  const fAt = afterHeader.search(TABLE_FOOTER_RE);
  // One row can be spread over several lines in a plain-text mail.
  const block = (fAt >= 0 ? afterHeader.slice(0, fAt) : afterHeader).replace(/\s+/g, " ").trim();
  if (!block) return [];

  // BBW/apparelgroup "QTY n ₹" rows first — the literal "QTY" makes them
  // unambiguous, so trying them before the looser patterns avoids mis-reads.
  {
    const items: OrderItem[] = [];
    QTY_ROW_RE.lastIndex = 0;
    for (let m = QTY_ROW_RE.exec(block); m; m = QTY_ROW_RE.exec(block)) {
      const name = cleanQtyName(m[1]);
      if (name.length < 2) continue;
      items.push({ name, qty: parseInt(m[2], 10), price: parseInrAmount(m[3]) });
      if (items.length >= 40) break;
    }
    if (items.length) return items;
  }

  for (const rowRe of [ROW_CURRENCY_RE, ROW_DECIMAL_RE]) {
    const items: OrderItem[] = [];
    rowRe.lastIndex = 0;
    for (let m = rowRe.exec(block); m; m = rowRe.exec(block)) {
      const name = decodeEntities(m[1]).replace(/^[\s·|,\-–—]+/, "").replace(/\s+SKU\s*:.*$/i, "").trim();
      if (name.length < 2) continue;
      items.push({ name, qty: parseInt(m[2], 10), price: parseInrAmount(m[3]) });
      if (items.length >= 40) break;
    }
    if (items.length) return items;
  }
  return [];
}

/** Best-effort single item from the subject line ("… order for <X>"). */
function itemsFromSubject(subject: string): OrderItem[] {
  const m = SUBJECT_ITEM_RE.exec(subject.trim());
  if (!m) return [];
  const name = m[1]
    .replace(/^your\s+/i, "")
    .replace(/[.…\s]+$/, "")                 // trailing "…" truncation
    .replace(/\s+(?:has|is|was|from|#).*$/i, "")  // "… has shipped", "… #123"
    .trim();
  return name.length >= 2 ? [{ name }] : [];
}

function extractTotal(content: string): number | undefined {
  // Plain-text mails pad their fields with blank space and empty lines, which
  // would push an amount out of its label's reach.
  const text = content.replace(/\s+/g, " ");
  // Payment-rail phrasing where the amount PRECEDES the keyword:
  // "Rs. 520 paid to Cosmo via PayEazy", "₹330 has been made". The label loop
  // below only finds "<label> … <amount>", so catch this pattern first.
  // A minus sign in front makes it a discount line ("- ₹100 Paid using …").
  const prePaid =
    /(?<![-–—]\s*)(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)\s+(?:paid\b|was\s+paid|has\s+been\s+(?:paid|made))/i.exec(text);
  if (prePaid) return parseInrAmount(prePaid[1]);

  for (const label of TOTAL_LABELS) {
    // A label can first appear as a column heading, far from any amount, so
    // keep looking until one has money beside it (same row/cell).
    for (const at of text.matchAll(new RegExp(label.source, "gi"))) {
      const near = text.slice(at.index, at.index + 48);
      const money = new RegExp(MONEY, "i").exec(near);
      if (money && !/\b(?:qty|quantity|colou?r|size|sub[\s-]?total|discount)\b/i.test(near.slice(at[0].length, money.index))) return parseInrAmount(money[1]);
    }
  }
  return undefined;
}

/** "₹ 1 500.00" → "₹ 1500.00". Only when the mail never groups with commas, so
 *  a quantity or a second price column can't be glued onto an amount. */
function joinSpacedThousands(text: string): string {
  return /(?:₹|rs\.?)\s*\d{1,3},\d{3}/i.test(text) ? text
    : text.replace(/((?:₹|rs\.?)\s*\d{1,3})\s(\d{3}\.\d{2})\b/gi, "$1$2");
}

export function parseGenericOrder(
  sender: string,
  subject: string,
  rawText: string,
  html: string
): ParsedOrder | null {
  const text = joinSpacedThousands(rawText);
  const hay = `${subject}\n${text}`;
  if (!ORDER_INTENT_RE.test(hay) || FAILED_PAYMENT_RE.test(subject)) return null;

  const total = extractTotal(text);
  if (total == null) return null;

  // Item detail, richest source first: schema.org markup → the strict line-item
  // table → the shared heuristic extractor over the text AND the stripped HTML
  // (some merchants' text/plain is junk but the HTML carries the items) → the
  // subject line as a last resort.
  const brand = merchantFromSender(sender);
  const strippedHtml = html ? stripHtml(html) : "";
  const items = extractItemsFromMarkup(html);
  if (items.length === 0) items.push(...itemsFromTable(text));
  if (items.length === 0) items.push(...extractItemsGeneral(text, brand));
  if (items.length === 0 && strippedHtml) items.push(...extractItemsGeneral(strippedHtml, brand));
  if (items.length === 0) items.push(...itemsFromSubject(subject));

  // A pure fulfilment ping (packed / shipped / dispatched) is NEVER the order —
  // drop it even when it repeats the full item list, as BBW/apparelgroup does in
  // every status email (else one purchase becomes four phantom rows).
  if (isInTransitStatusEmail(subject)) return null;
  // A "delivered"/other status with NO detail is just a status ping → skip. But a
  // "delivered" email that carries a real item table IS the receipt (Supertails,
  // Instamart) — keep it.
  if (isShippingStatusEmail(subject) && items.length === 0) return null;

  return {
    source: "generic",
    kind: /\brefund(ed)?\b/i.test(subject) ? "refund" : "order",
    order_ref: DOTTED_ORDER_REF_RE.exec(hay)?.[1] ?? ORDER_REF_RE.exec(hay)?.[1],
    merchant_name: merchantFromSender(sender),
    total_amount: total,
    items,
  };
}
