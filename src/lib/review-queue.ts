import { isOrderTxnPairCompatible } from "./order-match";
import type { OrderSource } from "./parsers/orders/types";

/**
 * Review is for a proposed order ↔ card-charge pair, never for an unpaired
 * order. This final guard protects the UI and approval endpoint if historic
 * data is inconsistent.
 */
export type ReviewQueueOrder = {
  id: string;
  source?: OrderSource;
  merchant_name?: string | null;
  review_status?: string | null;
  match_confidence?: string | null;
  txn_id: string | null;
  kind: "order" | "refund";
  total_amount: number | null;
  card_paid_amount?: number | null;
  order_at: string;
};

export type ReviewQueueTxn = {
  id: string;
  user_id: string;
  merchant?: string | null;
  amount_inr: number;
  txn_at: string;
  txn_type: "debit" | "credit";
};

/** The purchase detail and item search use the same eligibility rule. */
export function isConfirmedPurchase(order: {
  kind: string;
  review_status?: string | null;
  duplicate_of?: string | null;
}) {
  return order.kind === "order" && order.review_status === "confirmed" && !order.duplicate_of;
}

/** A likely purchase that still needs a yes or no. Never counted as confirmed. */
export function isProposedPurchase(order: Parameters<typeof isConfirmedPurchase>[0]) {
  return order.kind === "order" && order.review_status === "pending" && !order.duplicate_of;
}

/** Keep only genuine, still-compatible order ↔ transaction pairs. */
export function ordersWithValidReviewCharge<T extends ReviewQueueOrder>(
  orders: T[],
  txns: ReviewQueueTxn[],
  userId: string
): T[] {
  const txnById = new Map(txns.map((txn) => [txn.id, txn]));
  const compatible = orders.filter((order) => {
    if (!order.txn_id) return false;
    const txn = txnById.get(order.txn_id);
    // Medium and low confidence links only become confirmed through approval.
    const previouslyApproved = order.review_status === "confirmed"
      && (order.match_confidence === "medium" || order.match_confidence === "low");
    return txn?.user_id === userId && isOrderTxnPairCompatible(order, txn, { previouslyApproved });
  });
  const claims = new Map<string, number>();
  for (const order of compatible) {
    claims.set(order.txn_id!, (claims.get(order.txn_id!) ?? 0) + 1);
  }
  // One charge cannot truthfully fund two ordinary orders. Suppress an
  // ambiguous historic double-claim instead of letting array order pick one.
  return compatible.filter((order) => claims.get(order.txn_id!) === 1);
}
