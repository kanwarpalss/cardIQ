import { hasClockTime, hasOrderTxnAffinity, hasSimilarMerchantName, type OrderLite, type TxnLite } from "./order-match";
export function reviewGap(a: string, b: string) {
  const minutes = Math.abs(Date.parse(a) - Date.parse(b)) / 60000;
  if (!Number.isFinite(minutes)) return "Time unavailable";
  if (minutes < 1) return "Less than 1 min apart";
  if (minutes < 60) return `${Math.floor(minutes)} min apart`;
  const h = Math.floor(minutes / 60), m = Math.floor(minutes % 60);
  return h < 24 ? `${h}h${m ? ` ${m}m` : ""} apart` : `${Math.floor(h / 24)}d${h % 24 ? ` ${h % 24}h` : ""} apart`;
}
export function reviewReason(order: OrderLite & { match_confidence: string | null }, txn: TxnLite) {
  if (!hasOrderTxnAffinity(order, txn) && !hasSimilarMerchantName(order, txn)) return "Merchant names differ";
  if (order.match_confidence === "low") return "Another receipt or card transaction may match";
  if (Math.abs(Date.parse(order.order_at) - Date.parse(txn.txn_at)) > 2 * 86400000) return "The receipt and charge are several days apart";
  return order.match_confidence === "high" ? "Amount, merchant and timing align" : "Check the proposed payment link";
}
/** One line on why Spend is asking. A date-only alert gets no made-up minutes. */
export function proposalReason(order: OrderLite & { match_confidence: string | null }, txn: TxnLite) {
  const gap = hasClockTime(txn) ? reviewGap(order.order_at, txn.txn_at) : "";
  return `Same amount${gap ? `, ${gap.charAt(0).toLowerCase()}${gap.slice(1)}` : ""}. ${reviewReason(order, txn)}.`;
}
/** Keep receipt boilerplate available in Details, out of the scan line. */
export function reviewMerchant(raw: string | null, fallback: string) {
  const name = raw?.split(/\s+(?:\d{12,}\b|RRN\b|refund reference|refund amount)/i)[0]?.trim() || fallback;
  const words = name.split(/\s+/);
  const half = words.length / 2;
  return Number.isInteger(half) && words.slice(0, half).join(" ") === words.slice(half).join(" ") ? words.slice(0, half).join(" ") : name;
}
