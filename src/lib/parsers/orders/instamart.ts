import { extractItemsGeneral } from "./item-extract";
import { parseInrAmount, type ParsedOrder } from "./types";

/** Both instamart.in and the older Swiggy sender use this grocery receipt.
 * Grand Total is the purchase value; it states no card/wallet payment method.
 */
export function parseInstamartOrder(subject: string, text: string): ParsedOrder | null {
  if (!/instamart.*order.*delivered/i.test(subject) || /cancel|refund/i.test(subject)) return null;
  const ref = /order\s*(?:id|no)\s*[:#]?\s*(\d{6,})/i.exec(text)?.[1];
  const totals = [...text.matchAll(/\bGrand\s+Total\s*(?:₹|Rs\.?|INR)\s*([\d,]+(?:\.\d{1,2})?)/gi)].map(m => parseInrAmount(m[1]));
  if (!ref || !totals.length || totals.some(n => !Number.isFinite(n) || n <= 0 || n !== totals[0])) return null;
  const items = extractItemsGeneral(text, "Instamart");
  if (!items.length) return null;
  return { source: "generic", kind: "order", merchant_name: "Instamart", order_ref: ref, total_amount: totals[0], items };
}
