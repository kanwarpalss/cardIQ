import { hasSpendReceiptDetails, type GroupedVoucherSpendDetail } from "@/lib/spend-details";
import type { OrderRow } from "./TransactionsTable";
import { isConfirmedPurchase } from "@/lib/review-queue";
import { isDiningSource } from "@/lib/order-merchant";
import { orderSourceLabel } from "@/lib/order-source-label";

interface Props {
  transactionId: string;
  order: OrderRow | undefined;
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

export default function TransactionSpendDetails({
  transactionId,
  order: linkedReceipt,
  voucherGroups,
}: Props) {
  const order = linkedReceipt && isConfirmedPurchase(linkedReceipt) ? linkedReceipt : undefined;
  const hasReceipt = hasSpendReceiptDetails(order);
  const dining = order && isDiningSource(order.source);
  return (
    <tr id={`spend-details-${transactionId}`} className="border-b border-wire bg-ink/40">
      <td colSpan={5} className="px-5 py-3">
        <div className="ml-6 space-y-2">
          {order && hasReceipt && (
            <div className="space-y-2">
              <div className="flex items-center gap-2 flex-wrap">
                <span className={`text-2xs uppercase tracking-widest ${dining ? "text-mist/90" : "text-gold/70"}`}>
                  {dining ? "Dining receipt" : order.source === "razorpay" ? orderSourceLabel(order.source) : `${orderSourceLabel(order.source)} order`}
                </span>
                {!dining && order.merchant_name && (
                  <span className="text-xs text-mist/80">{order.merchant_name}</span>
                )}
                <ConfidenceChip level={order.match_confidence} status={order.review_status} />
                {order.order_ref && (
                  <span className={`text-2xs ml-auto tabular-nums ${dining ? "text-mist/90" : "text-mist/65"}`}>#{order.order_ref}</span>
                )}
              </div>
              {order.items.length > 0 && <ul className="space-y-0.5">
                {order.items.map((item, index) => (
                  <li key={index} className="flex items-baseline gap-2 text-xs">
                    <span className="text-mist/70">
                      {item.qty != null && item.qty !== 1 ? `${item.qty} × ` : ""}{item.name}
                    </span>
                    {item.price != null && (
                      <span className="text-mist/40 tabular-nums ml-auto">{fmtExact(item.price)}</span>
                    )}
                  </li>
                ))}
              </ul>}
              {order.total_amount != null && (!dining || (order.card_paid_amount != null && Number(order.card_paid_amount) !== Number(order.total_amount))) && (
                <div className="text-2xs text-mist/75 pt-1 border-t border-wire/50">
                  {dining ? "Total paid" : "Order total"} {fmtExact(Number(order.total_amount))}
                </div>
              )}
            </div>
          )}
          {voucherGroups.length > 0 && (
            <div className={`space-y-2 ${hasReceipt ? "pt-2 border-t border-wire/50" : ""}`}>
              <div className="flex items-center gap-2">
                <span className="text-2xs uppercase tracking-widest text-gold/70">Voucher purchase</span>
                <span className="text-2xs text-mist/40 ml-auto">
                  Face value {fmtExact(voucherGroups.reduce((sum, voucher) => sum + voucher.total, 0))}
                </span>
              </div>
              <ul className="space-y-0.5">
                {voucherGroups.map((voucher) => (
                  <li
                    key={`${voucher.brand}-${voucher.faceValue}`}
                    className="flex items-baseline gap-2 text-xs"
                  >
                    <span className="text-mist/70">
                      {voucher.quantity > 1 ? `${voucher.quantity} × ` : ""}{voucher.brand} voucher
                    </span>
                    <span className="text-mist/40 tabular-nums ml-auto">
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
