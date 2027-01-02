/** One association plan for Gmail sync, imports and offline repair. No I/O. */
import { clockSettles, hasClockTime, hasOrderTxnAffinity, learnedBillingNames, learnedFor, hasSimilarMerchantName, isOrderTxnPairCompatible, matchOrderToTxn, matchSplitOrderToTxn, orderMatchRank, reviewStatusFor, type MatchConfidence, type TxnLite } from "./order-match";
import { planDedup } from "./order-dedup";
import { compatibleVoucherKeys, isInferredFifoEligible, normalizeBrand, reconcileWithInferred, type Draw, type VoucherPaidOrder, type VoucherPurchase } from "./voucher-bridge";
import { chargeIssuer, matchIshopBookings, matchVoucherBatchToCharge, voucherIssuer } from "./voucher-match";
import type { PortalBooking } from "./voucher-limits/limits";
import { withoutRepeats } from "./voucher-repeats";
import { isObsoleteAmazonDeliveryOrder } from "./imports/order-upload";
import type { OrderSource } from "./parsers/orders/types";

export type WorkflowOrder = {
  id: string; source: OrderSource; kind: "order" | "refund";
  gmail_message_id: string; merchant_name: string | null; order_ref: string | null;
  total_amount: number | null; card_paid_amount: number | null; voucher_paid_amount: number | null;
  voucher_brand_key: string | null; payment_evidence: "manual" | "email" | "inferred_split" | null;
  order_at: string; items: unknown[] | null; txn_id: string | null;
  review_status: string; match_confidence: MatchConfidence | null; duplicate_of: string | null;
  match_reviewed_at?: string | null;
  voucher_draws: Array<Draw & { evidence?: string }> | null;
};
export type WorkflowVoucher = {
  id: string; gmail_message_id: string; code?: string | null; brand_key: string; face_value: number;
  purchased_at: string; txn_id: string | null; match_confidence: MatchConfidence | null;
  raw_subject?: string | null; funding_source?: string | null;
};
export const WORKFLOW_ORDER_COLUMNS = "id,source,kind,gmail_message_id,merchant_name,order_ref,total_amount,card_paid_amount,voucher_paid_amount,voucher_brand_key,payment_evidence,order_at,items,txn_id,review_status,match_confidence,duplicate_of,voucher_draws";
export const WORKFLOW_VOUCHER_COLUMNS = "id,gmail_message_id,code,brand_key,face_value,purchased_at,txn_id,match_confidence,raw_subject,funding_source";
export const WORKFLOW_TXN_COLUMNS = "id,amount_inr,txn_at,merchant,txn_type,gmail_message_id";
const MARKETPLACE = new Set(["swiggy", "zomato", "bigbasket", "amazon", "blinkit", "district", "eazydiner", "bookmyshow"]);
export const orderBrandKey = (o: { source: string; merchant_name: string | null }) =>
  normalizeBrand(MARKETPLACE.has(o.source) ? o.source : o.merchant_name ?? o.source);
const rank = (o: WorkflowOrder) => orderMatchRank({ source: o.source, itemsCount: o.items?.length ?? 0 });
const round = (n: number) => Math.round(n * 100) / 100;
const userReviewed = (o: WorkflowOrder) => o.review_status === "confirmed" &&
  (Boolean(o.match_reviewed_at) || o.match_confidence === "medium" || o.match_confidence === "low");

export function planOrderWorkflow(input: { orders: WorkflowOrder[]; vouchers: WorkflowVoucher[]; txns: TxnLite[]; bookings?: PortalBooking[] }) {
  const orders = input.orders.map(o => ({ ...o }));
  // A resent or quoted email repeats a voucher. Only its first row is money.
  const vouchers = withoutRepeats(input.vouchers).map(v => ({ ...v }));
  const active = orders.filter(o => !isObsoleteAmazonDeliveryOrder(o));
  const stats = { matched: 0, autoConfirmed: 0, promoted: 0, pending: 0, duplicates: 0, voucherFunding: 0, splits: 0, likelyVoucher: 0, invalidReleased: 0, fundingReleased: 0 };
  for (const o of active) {
    // Wallet-only receipts historically stored a null card portion, which the
    // matcher interpreted as the entire total. Explicit full-voucher evidence
    // means ZERO direct card payment, including for legacy receipt rows.
    if (o.review_status !== "rejected" && !userReviewed(o) && o.payment_evidence !== "manual" && o.kind === "order" && o.voucher_paid_amount != null && o.voucher_paid_amount > 0 &&
      o.total_amount != null && o.card_paid_amount == null && round(o.total_amount) === round(o.voucher_paid_amount)) {
      o.card_paid_amount = 0;
      if (o.txn_id) { o.txn_id = null; o.match_confidence = null; }
    }
    const charge=o.txn_id?input.txns.find(t=>t.id===o.txn_id):null;
    if(o.txn_id&&o.review_status!=="rejected"&&!userReviewed(o)&&o.payment_evidence!=="manual"&&(!charge||!isOrderTxnPairCompatible(o,charge))){
      Object.assign(o,{txn_id:null,match_confidence:null,review_status:"unmatched"});stats.invalidReleased++;
      // The card and voucher portions were worked out from that charge alone.
      if(o.payment_evidence==="inferred_split")Object.assign(o,{card_paid_amount:null,voucher_paid_amount:null,voucher_brand_key:null,payment_evidence:null});
    }
  }
  const byId = new Map(orders.map(o => [o.id, o]));

  // Resolve duplicate reports before choosing charges. Never independently
  // reimplement the merchant-first transfer rule used by historical repairs.
  // Human payment decisions and rejections are outside automatic duplicate
  // cleanup. Their existing charges remain reserved in `used` below.
  const dedupActions = (["order", "refund"] as const).flatMap(kind => planDedup(active.filter(o =>
    o.kind === kind && o.payment_evidence !== "manual" && o.review_status !== "rejected" && !userReviewed(o)
  ).map(o => ({ ...o, itemsCount: o.items?.length ?? 0, merchantKey: orderBrandKey(o) }))));
  const blockedTransfers = new Set<string>();
  // Who held each charge before the clean-up, and what their receipts prove:
  // the shop's billing name, and the minute it was paid.
  const holders = new Map(active.filter(o => o.txn_id && o.review_status === "confirmed" && o.match_confidence === "high").map(o => [o.txn_id!, o]));
  const proven: { shop: string | null; charge: string | null }[] = [];
  const paidAt = new Map<string, string>();
  for (const a of dedupActions) {
    if (a.kind === "transfer") {
      const primary = byId.get(a.primaryId)!;
      const txn = input.txns.find(t => t.id === a.txnId);
      // Paid twice within minutes: the fuller receipt belongs to the nearer charge.
      const away = (t: TxnLite) => Math.abs(Date.parse(t.txn_at) - Date.parse(primary.order_at));
      const nearer = !!txn && hasClockTime(txn) && input.txns.some(t => t.id !== txn.id && hasClockTime(t)
        && isOrderTxnPairCompatible(primary, t) && hasOrderTxnAffinity(primary, t) && away(t) < away(txn));
      if (!txn || nearer || !isOrderTxnPairCompatible(primary, txn) || vouchers.some(v => v.txn_id === a.txnId)) { blockedTransfers.add(a.primaryId); continue; }
      // Re-evaluate using the receiving receipt's merchant and competing
      // evidence in the ordinary matching pass below. When both receipts name
      // the same shop, the confirmed one already proved what the bank calls it.
      const holder = holders.get(txn.id);
      if (holder && holder.id !== primary.id && hasSimilarMerchantName(primary, { ...txn, merchant: holder.merchant_name })) {
        proven.push({ shop: primary.merchant_name, charge: txn.merchant });
        paidAt.set(primary.id, holder.order_at);
      }
      Object.assign(primary, { txn_id: a.txnId, match_confidence: "low", review_status: "pending", duplicate_of: null });
    } else if (a.kind === "unflag") byId.get(a.id)!.duplicate_of = null;
    else {
      if (blockedTransfers.has(a.primaryId)) continue;
      Object.assign(byId.get(a.id)!, { duplicate_of: a.primaryId, review_status: "pending", ...(a.releaseTxn ? { txn_id: null, match_confidence: null } : {}) });
      stats.duplicates++;
    }
  }
  // A voucher pinned to the other shop's charge is proof of a wrong link, and it
  // also hides that charge from the vouchers it really paid for. Let it go.
  const merchants = new Map(input.txns.map(t => [t.id, t.merchant]));
  const misfunded = new Set<string>();
  for (const v of vouchers) {
    const sold = voucherIssuer(v), paid = v.txn_id ? chargeIssuer(merchants.get(v.txn_id)) : null;
    if (!sold || !paid || sold === paid) continue;
    Object.assign(v, { txn_id: null, match_confidence: null });
    misfunded.add(v.id); stats.fundingReleased++;
  }
  const used = new Set([
    ...orders.map(o => o.txn_id), ...input.vouchers.filter(v => !misfunded.has(v.id)).map(v => v.txn_id),
  ].filter((id): id is string => !!id));
  const batches = new Map<string, WorkflowVoucher[]>();
  for (const v of vouchers) batches.set(v.gmail_message_id, [...batches.get(v.gmail_message_id) ?? [], v]);
  const ishop = matchIshopBookings(input.bookings ?? [], input.txns, used);
  for (const batch of [...batches.values()].sort((a, b) => a[0].purchased_at.localeCompare(b[0].purchased_at))) {
    // Existing funding is retained; do not steal a card charge from an order.
    if (batch.some(v => v.txn_id)) continue;
    const issuer = voucherIssuer(batch[0]);
    const booked = ishop.get(batch[0].gmail_message_id);
    const match = issuer === "ishop" ? (booked && !used.has(booked.txnId) ? booked : null)
      : issuer !== "gyftr" ? null : matchVoucherBatchToCharge({ faceValue: batch.reduce((sum, v) => sum + v.face_value, 0), purchasedAt: batch[0].purchased_at, voucherCount: batch.length }, input.txns, used);
    if (!match) continue;
    for (const v of batch) Object.assign(v, { txn_id: match.txnId, match_confidence: match.confidence });
    used.add(match.txnId); stats.voucherFunding += batch.length;
  }
  const learned = learnedBillingNames([...orders.filter(o => o.txn_id && userReviewed(o)).map(o => ({ shop: o.merchant_name, charge: merchants.get(o.txn_id!) ?? null })), ...proven]);
  const billed = new Map(active.map(o => [o.id, { ...o, billed_as: learnedFor(learned, o.merchant_name) }]));
  const eligible = active.filter(o => !o.duplicate_of && o.review_status !== "rejected");
  // Narrow ordinary matching by amount before the shared guard parses dates.
  // Neighbouring rupee buckets cover the full ₹0.75 tolerance; restore input
  // order so equal-distance candidates keep the same deterministic tie-break.
  const txnPositions = new Map(input.txns.map((t, i) => [t, i]));
  const byRupee = new Map<number, TxnLite[]>();
  for (const t of input.txns) {
    if (!Number.isFinite(t.amount_inr) || t.amount_inr <= 0) continue;
    const key = Math.floor(t.amount_inr);
    const bucket = byRupee.get(key) ?? [];
    bucket.push(t); byRupee.set(key, bucket);
  }
  const candidates = eligible.filter(o => (!o.txn_id || o.review_status === "pending") && !(o.kind === "order" && o.voucher_paid_amount != null && o.voucher_paid_amount >= (o.total_amount ?? Infinity)))
    .sort((a, b) => rank(b) - rank(a) || a.order_at.localeCompare(b.order_at) || a.id.localeCompare(b.id));
  // Two rounds: what can be proven claims its charge first, so a guess for one
  // shop can never sit on a charge that carries another shop's name.
  for (const [round, o] of [...candidates.map(o => [1, o] as const), ...candidates.map(o => [2, o] as const)]) {
    if (round === 2 && o.txn_id && o.review_status === "confirmed") continue;
    const available = new Set(used);
    // Pending proposals may become automatic, but never change their proposed
    // charge behind the user's back, nor release somebody else's claim.
    if (o.txn_id && orders.filter(x => x.txn_id === o.txn_id).length === 1 && !vouchers.some(v => v.txn_id === o.txn_id)) available.delete(o.txn_id);
    const amount = o.kind === "refund" ? o.total_amount : o.card_paid_amount ?? o.total_amount;
    const bucket = Math.floor(amount ?? NaN);
    const pool = [...new Set([bucket - 1, bucket, bucket + 1])].flatMap(key => byRupee.get(key) ?? [])
      .sort((a,b) => txnPositions.get(a)! - txnPositions.get(b)!);
    const match = matchOrderToTxn(billed.get(o.id)!, pool, available);
    if (!match || (o.txn_id && match.txnId !== o.txn_id)) continue;
    const charge = input.txns.find(t => t.id === match.txnId)!;
    const named = hasOrderTxnAffinity(billed.get(o.id)!, charge);
    const clock = hasClockTime(charge) ? charge.txn_at : paidAt.get(o.id);
    const rival = eligible.some(other => other.id !== o.id && (!other.txn_id || other.txn_id === charge.id)
      && isOrderTxnPairCompatible(other, charge)
      // Same amount, but the charge names this shop and not that one, or that
      // order was half a day away while this one was minutes away.
      && !(named && !hasOrderTxnAffinity(billed.get(other.id)!, charge) && !hasSimilarMerchantName(other, charge))
      && !(clock && clockSettles(clock, o.order_at, [other.order_at], named)));
    const confidence = rival ? "low" : match.confidence;
    if (round === 1 && confidence !== "high") continue;
    if (o.txn_id) {
      if (confidence === "high") {
        o.review_status = "confirmed"; o.match_confidence = "high"; stats.promoted++;
      } else if (o.match_confidence !== confidence) {
        o.match_confidence = confidence;
      }
      continue;
    }
    Object.assign(o, { txn_id: match.txnId, match_confidence: confidence, review_status: reviewStatusFor(confidence) });
    used.add(match.txnId); stats.matched++;
    if (confidence === "high") stats.autoConfirmed++; else stats.pending++;
  }

  const purchases: VoucherPurchase[] = vouchers.map(v => ({ id: v.id, brand: v.brand_key, faceValue: v.face_value, purchasedAt: v.purchased_at, cardTxnId: v.txn_id }));
  type Evidence = VoucherPaidOrder & { evidence: "manual" | "email" | "inferred_split" };
  const evidence: Evidence[] = eligible.filter(o => o.kind === "order" && Number(o.voucher_paid_amount) > 0)
    .map(o => ({ id: o.id, brand: orderBrandKey(o), voucherBrand: o.voucher_brand_key, amount: o.voucher_paid_amount!, orderedAt: o.order_at,
      priority: o.payment_evidence === "manual" ? 2 : o.payment_evidence === "email" ? 1 : 0,
      ...(o.payment_evidence === "manual" && o.voucher_draws?.length ? { reservedDraws: o.voucher_draws } : {}),
      evidence: o.payment_evidence === "manual" ? "manual" : o.payment_evidence === "inferred_split" ? "inferred_split" : "email" }));
  // Rejecting a card link does not revoke a separately verified wallet payment.
  // Keep its stored allocations byte-for-byte and reserve their balance first.
  for (const o of active.filter(o => o.review_status === "rejected" && !o.duplicate_of && o.voucher_draws?.length)) {
    evidence.push({id:o.id,brand:orderBrandKey(o),voucherBrand:o.voucher_brand_key,amount:o.voucher_draws!.reduce((sum,d)=>sum+d.amount,0),orderedAt:o.order_at,priority:3,reservedDraws:o.voucher_draws!,evidence:"manual"});
  }

  // Deduct evidence before testing splits. A candidate must be entirely covered
  // by real, already-issued balance; failed splits reserve neither money nor a
  // charge, leaving both available for the next genuine purchase.
  const purchaseDates = purchases.map(v => ({ id: v.id, brand: normalizeBrand(v.brand), at: Date.parse(v.purchasedAt) }));
  const gatewayClaims = eligible.filter(o => o.source === "razorpay" && o.txn_id &&
    o.payment_evidence !== "manual" && !userReviewed(o));
  const voucherFundingIds = new Set(vouchers.map(v => v.txn_id));
  let evidenceStates: Map<string, number> | undefined;
  let splitUsed: Set<string> | undefined;
  for (const o of eligible.filter(o => !o.txn_id && o.kind === "order" && o.voucher_paid_amount == null && o.source !== "razorpay" && (o.items?.length ?? 0) > 0)
    .sort((a, b) => a.order_at.localeCompare(b.order_at) || a.id.localeCompare(b.id))) {
    evidenceStates ??= new Map(reconcileWithInferred(purchases, evidence, []).vouchers.map(v => [v.voucherId, v.remaining]));
    const allowed = compatibleVoucherKeys(orderBrandKey(o));
    const orderedAt = Date.parse(o.order_at);
    const balance = purchaseDates.filter(v => allowed.includes(v.brand) && v.at <= orderedAt)
      .reduce((sum, v) => sum + (evidenceStates!.get(v.id) ?? 0), 0);
    if (balance <= 0) continue;

    // A rejected split changes neither the voucher balance nor the set of
    // claimed charges. Rebuild these only after accepting a split.
    if (!splitUsed) {
      splitUsed = new Set(used);
      for (const gateway of gatewayClaims) {
        const chargeId = gateway.txn_id;
        if (chargeId && !voucherFundingIds.has(chargeId) && !orders.some(other => other.id !== gateway.id && other.txn_id === chargeId)) {
          splitUsed.delete(chargeId);
        }
      }
    }
    const split = matchSplitOrderToTxn(o, input.txns, balance, splitUsed);
    if (!split) continue;
    const rival = eligible.some(other => other.id !== o.id && !other.txn_id && other.kind === "order" && other.voucher_paid_amount == null
      && other.source !== "razorpay" && (other.items?.length ?? 0) > 0 && matchSplitOrderToTxn(other, input.txns.filter(t => t.id === split.txnId), balance, splitUsed));
    if (rival) continue;
    const candidate: Evidence = { id: o.id, brand: orderBrandKey(o), amount: split.voucherAmount, orderedAt: o.order_at, evidence: "inferred_split" };
    const attr = reconcileWithInferred(purchases, [...evidence, candidate], []).orders.find(a => a.orderId === o.id);
    if (!attr || attr.shortfall !== 0) continue;
    Object.assign(o, { txn_id: split.txnId, card_paid_amount: split.cardAmount, voucher_paid_amount: split.voucherAmount,
      voucher_brand_key: null, payment_evidence: "inferred_split", match_confidence: split.confidence, review_status: reviewStatusFor(split.confidence) });
    used.add(split.txnId); evidence.push(candidate); stats.splits++;
    evidenceStates = undefined;
    splitUsed = undefined;
    for (const gateway of gatewayClaims.filter(g => g.txn_id === split.txnId)) {
      Object.assign(gateway, { txn_id: null, match_confidence: null, duplicate_of: o.id, review_status: "pending" });
    }
  }
  const evidenceIds = new Set(evidence.map(o => o.id));
  const inferred = eligible.filter(o => !evidenceIds.has(o.id) && isInferredFifoEligible({
    kind: o.kind, duplicateOf: o.duplicate_of, reviewStatus: o.review_status, txnId: o.txn_id,
    voucherPaidAmount: o.voucher_paid_amount, cardPaidAmount: o.card_paid_amount, source: o.source, total: o.total_amount ?? 0, itemCount: o.items?.length ?? 0,
  })).map(o => ({ id: o.id, brand: orderBrandKey(o), amount: o.total_amount!, orderedAt: o.order_at }));
  const bridge = reconcileWithInferred(purchases, evidence, inferred);
  const evidenceById = new Map(evidence.map(o => [o.id, o.evidence]));
  const draws = new Map(bridge.orders.map(o => [o.orderId, o.draws.map(d => ({ ...d, amount: round(d.amount), evidence: evidenceById.get(o.orderId) ?? "inferred_fifo" }))]));
  for (const o of active) {
    if (o.review_status === "rejected") continue;
    o.voucher_draws = draws.get(o.id) ?? [];
    if (o.voucher_draws.some(d => d.evidence === "inferred_fifo")) stats.likelyVoucher++;
  }
  return { orders, vouchers, stats };
}
