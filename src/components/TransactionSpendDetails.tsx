"use client";

import { useRef, useState } from "react";
import type { TxnLite } from "@/lib/order-match";
import type { OrderSource } from "@/lib/parsers/orders/types";
import { proposalReason, reviewMerchant } from "@/lib/review-presentation";
import { refreshAfterDecision, saveReviewDecision, type ReviewDecision } from "@/lib/review-decision";
import { hasSpendReceiptDetails, shouldShowOrderTotal, type GroupedVoucherSpendDetail } from "@/lib/spend-details";
import type { OrderRow } from "./TransactionsTable";
import { isConfirmedPurchase } from "@/lib/review-queue";
import { isDiningSource } from "@/lib/order-merchant";
import { orderSourceLabel } from "@/lib/order-source-label";

interface Props {
  transaction: TxnLite;
  order: OrderRow | undefined;
  /** A likely order for this charge that still needs a yes or no. */
  proposal?: OrderRow;
  voucherGroups: GroupedVoucherSpendDetail[];
}

const fmtExact = (value: number) =>
  "₹" + Number(value).toLocaleString("en-IN", { maximumFractionDigits: 2 });

function ConfidenceChip({
  level,
  status,
}: {
  level: OrderRow["match_confidence"];
  status?: OrderRow["review_status"];
}) {
  if (status === "confirmed") {
    return (
      <span className="text-2xs px-1.5 py-0.5 rounded-md border whitespace-nowrap text-emerald border-emerald/30 bg-emerald/5">
        ✓ confirmed
      </span>
    );
  }
  if (!level) return null;
  const map = {
    high: { label: "✓ matched", cls: "text-emerald border-emerald/30 bg-emerald/5" },
    medium: { label: "≈ likely match", cls: "text-gold border-gold/30 bg-gold/5" },
    low: { label: "? possible match", cls: "text-mist/60 border-rim bg-raised" },
  } as const;
  const { label, cls } = map[level];
  return (
    <span className={`text-2xs px-1.5 py-0.5 rounded-md border whitespace-nowrap ${cls}`}>
      {label}
    </span>
  );
}

function ItemList({ items }: { items: OrderRow["items"] }) {
  return (
    <ul className="space-y-0.5">
      {items.map((item, index) => (
        <li key={index} className="flex items-baseline gap-2 text-xs">
          <span className="text-mist/80">
            {item.qty != null && item.qty !== 1 ? `${item.qty} × ` : ""}{item.name}
          </span>
          {item.price != null && (
            <span className="text-mist/70 tabular-nums ml-auto">{fmtExact(item.price)}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

const NO_ITEMS = "This receipt gives the total but doesn’t list the items.";

/** "Was this it?" with the two answers. Either one also settles it in Review. */
function ProposedMatch({ order, transaction }: { order: OrderRow; transaction: TxnLite }) {
  const [saving, setSaving] = useState<ReviewDecision | null>(null);
  const [error, setError] = useState<string | null>(null);
  const lock = useRef(false);
  async function decide(action: ReviewDecision) {
    if (lock.current) return;
    lock.current = true; setSaving(action); setError(null);
    try {
      await saveReviewDecision(order.id, action);
      await refreshAfterDecision();
    } catch (e) { setError(e instanceof Error ? e.message : "Couldn't save. Please retry."); }
    finally { lock.current = false; setSaving(null); }
  }
  const why = proposalReason({
    source: order.source as OrderSource, kind: order.kind, merchant_name: order.merchant_name,
    total_amount: Number(order.total_amount), order_at: order.order_at ?? transaction.txn_at, match_confidence: order.match_confidence,
  }, transaction);
  return (
    <div className="space-y-2">
      <p className="text-sm text-mist">Was this {reviewMerchant(order.merchant_name, orderSourceLabel(order.source))}?</p>
      <p className="text-xs text-mist/75">{why}</p>
      {order.items.length > 0 ? <ItemList items={order.items} /> : <p className="text-xs text-mist/70">{NO_ITEMS}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={!!saving} onClick={() => void decide("approve")}
          className="min-h-11 px-4 rounded-xl text-xs font-semibold bg-emerald/10 border border-emerald/25 text-emerald hover:bg-emerald/20 disabled:opacity-40">
          {saving === "approve" ? "Saving…" : "Yes, that’s it"}
        </button>
        <button type="button" disabled={!!saving} onClick={() => void decide("reject")}
          className="min-h-11 px-3 rounded-xl text-xs text-ruby hover:bg-ruby/5 disabled:opacity-40">
          {saving === "reject" ? "Saving…" : "Not this one"}
        </button>
      </div>
      {error && <p role="alert" className="text-xs text-ruby">{error}</p>}
    </div>
  );
}

export default function TransactionSpendDetails({
  transaction,
  order: linkedReceipt,
  proposal,
  voucherGroups,
}: Props) {
  const order = linkedReceipt && isConfirmedPurchase(linkedReceipt) ? linkedReceipt : undefined;
  const hasReceipt = hasSpendReceiptDetails(order);
  const dining = order && isDiningSource(order.source);
  return (
    <tr id={`spend-details-${transaction.id}`} className="border-b border-wire bg-ink/40">
      <td colSpan={5} className="px-5 py-3">
        <div className="ml-6 space-y-2">
          {order && hasReceipt && (
            <div className="space-y-2">
              <div className="flex items-center gap-2 flex-wrap">
                <span className={`text-2xs uppercase tracking-widest ${dining ? "text-mist/90" : "text-gold"}`}>
                  {dining ? "Dining receipt" : order.source === "razorpay" ? orderSourceLabel(order.source) : `${orderSourceLabel(order.source)} order`}
                </span>
                {!dining && order.merchant_name && order.merchant_name.toLowerCase() !== orderSourceLabel(order.source).toLowerCase() && (
                  <span className="text-xs text-mist/80">{order.merchant_name}</span>
                )}
                <ConfidenceChip level={order.match_confidence} status={order.review_status} />
                {order.order_ref && (
                  <span className={`text-2xs ml-auto tabular-nums text-mist/90`}>#{order.order_ref}</span>
                )}
              </div>
              {order.items.length > 0 ? <ItemList items={order.items} /> : !dining && <p className="text-xs text-mist/70">{NO_ITEMS}</p>}
              {shouldShowOrderTotal(order, transaction.amount_inr) && (
                <div className="text-2xs text-mist/75 pt-1 border-t border-wire/50">
                  {dining ? "Total paid" : "Order total"} {fmtExact(Number(order.total_amount))}
                </div>
              )}
            </div>
          )}
          {!hasReceipt && proposal && <ProposedMatch order={proposal} transaction={transaction} />}
          {voucherGroups.length > 0 && (
            <div className={`space-y-2 ${hasReceipt ? "pt-2 border-t border-wire/50" : ""}`}>
              <div className="flex items-center gap-2">
                <span className="text-2xs uppercase tracking-widest text-gold">Voucher purchase</span>
                <span className="text-2xs text-mist/80 ml-auto">
                  Face value {fmtExact(voucherGroups.reduce((sum, voucher) => sum + voucher.total, 0))}
                </span>
              </div>
              <ul className="space-y-0.5">
                {voucherGroups.map((voucher) => (
                  <li
                    key={`${voucher.brand}-${voucher.faceValue}`}
                    className="flex items-baseline gap-2 text-xs"
                  >
                    <span className="text-mist/80">
                      {voucher.quantity > 1 ? `${voucher.quantity} × ` : ""}{voucher.brand} voucher
                    </span>
                    <span className="text-mist/70 tabular-nums ml-auto">
                      {voucher.quantity > 1
                        ? `${fmtExact(voucher.faceValue)} each · ${fmtExact(voucher.total)}`
                        : fmtExact(voucher.faceValue)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </td>
    </tr>
  );
}
