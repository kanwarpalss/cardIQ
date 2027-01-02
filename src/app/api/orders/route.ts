import { NextResponse } from "next/server";
import { isObsoleteAmazonDeliveryOrder } from "@/lib/imports/order-upload";
import { createClient } from "@/lib/supabase/server";
import { isMissingTableError, isMissingColumnError } from "@/lib/supabase/errors";
import { fetchAllPaginated, type PageResult } from "@/lib/paginate";
import { importedOrderCoverage } from "@/lib/order-coverage";
import { orderDisplay } from "@/lib/order-display";
import { isNeverAnOrder } from "@/lib/parsers/orders/registry";
import { ordersWithValidReviewCharge, type ReviewQueueOrder, type ReviewQueueTxn } from "@/lib/review-queue";

// GET /api/orders — the standalone Orders ledger (V2 feature C).
//
// Returns purchase and refund receipts whether or not they match a card txn.
// Voucher-paid orders
// (Amazon via gyftr, etc.) never marry a card charge, so they live here and
// nowhere else. The client filters/searches/paginates from this payload, same
// shape-contract as /api/transactions/all.
//
// For linked orders we attach the paying transaction (card + amount + date) so
// the ledger can show "paid on card ••4321" without a second round-trip.
//
// Migration tolerance: works before 014 (review_status) by degrading — the row
// just comes back without a review state and the client falls back to txn_id
// for the link badge. Missing orders table (011 not run) → clear notice.

// Columns present since the orders table existed — always safe to select.
const SAFE_COLUMNS =
  "id, source, kind, gmail_message_id, order_ref, merchant_name, total_amount, order_at, items, txn_id, match_confidence, raw_subject";
// Added by later migrations (014/015/016). Each is dropped from the query if its
// migration hasn't been run, so the ledger still renders on a partial schema.
const OPTIONAL_COLUMNS = [
  "review_status", "voucher_draws", "duplicate_of",
  "card_paid_amount", "voucher_paid_amount", "voucher_brand_key", "payment_evidence",
];
const PAGE = 1000;
const PAYMENT_BATCH_SIZE = 100;
const PAYMENT_BATCHES_IN_FLIGHT = 6;

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  // The first page's exact count (only requested on that page) tells
  // fetchAllPaginated how many more pages exist, so they can all be fetched
  // in parallel instead of one round-trip at a time (2026-09-04, same fix
  // already applied to /api/transactions/all — a 2500+ row account was
  // paying for 3+ sequential round-trips here alone).
  const optional = [...OPTIONAL_COLUMNS];
  const fetchOrdersPage = (from: number, pageSize: number) =>
    supabase
      .from("orders")
      .select([SAFE_COLUMNS, ...optional].join(", "), from === 0 ? { count: "exact" } : undefined)
      .eq("user_id", user.id)
      .order("order_at", { ascending: false })
      .order("id")
      .range(from, from + pageSize - 1) as unknown as Promise<PageResult<Record<string, unknown>>>;

  let result = await fetchAllPaginated(fetchOrdersPage, PAGE);
  // Migration tolerance: drop optional columns one at a time and retry from
  // scratch until the column set works, exactly as before — only page 0 ever
  // needs to renegotiate; once it succeeds, every column is known-good for
  // the whole table, so the remaining pages fetch in parallel with no risk
  // of hitting a different missing-column error partway through.
  while (result.error) {
    if (isMissingTableError(result.error)) {
      return NextResponse.json({ error: "missing_orders_table", orders: [] }, { status: 400 });
    }
    const missing = optional.find((c) => isMissingColumnError(result.error, c));
    if (!missing) {
      return NextResponse.json({ error: result.error.message }, { status: 500 });
    }
    optional.splice(optional.indexOf(missing), 1);
    result = await fetchAllPaginated(fetchOrdersPage, PAGE);
  }

  // Existing Amazon Delivered email rows are hidden immediately. A later
  // Amazon CSV upload also removes them from the database, but this keeps
  // the ledger truthful for users who imported their export previously.
  const orders = result.rows.filter((order) => !isObsoleteAmazonDeliveryOrder(order));

  // A rejected payment match can still be a real purchase. Hide retired rows
  // only when the saved email header also fails the sync's sender rule.
  const retired = orders.filter(order => order.review_status === "rejected" && !order.txn_id &&
    order.payment_evidence !== "manual" && !(Array.isArray(order.voucher_draws) && order.voucher_draws.length));
  const retiredIds = retired.map(order => order.gmail_message_id as string);
  const subjects = new Map(retired.map(order => [order.gmail_message_id, order.raw_subject as string | null]));
  const excluded = new Set<string>();
  for (let i = 0; i < retiredIds.length; i += PAGE) {
    const ids = retiredIds.slice(i, i + PAGE);
    // Keep URLs short even when a long account history has many rejected links.
    const headers = await Promise.all(Array.from({ length: Math.ceil(ids.length / PAYMENT_BATCH_SIZE) }, (_, index) =>
      supabase.from("gmail_seen_messages").select("gmail_message_id, raw_from")
        .eq("user_id", user.id).in("gmail_message_id", ids.slice(index * PAYMENT_BATCH_SIZE, (index + 1) * PAYMENT_BATCH_SIZE))));
    for (const { data, error } of headers) {
      if (error && !isMissingTableError(error) && !isMissingColumnError(error, "raw_from")) {
        return NextResponse.json({ error: "Couldn't check old order emails. Please retry." }, { status: 500 });
      }
      for (const header of data ?? []) {
        if (header.raw_from && isNeverAnOrder(header.raw_from, subjects.get(header.gmail_message_id) ?? "")) {
          excluded.add(header.gmail_message_id);
        }
      }
    }
  }
  const all = orders.filter(order => !excluded.has(order.gmail_message_id as string) && orderDisplay(order));

  // Attach the paying transaction for linked orders (two-query, not a PostgREST
  // embed — boringly reliable, and matched-order counts are modest). Voucher-
  // funded orders carry no txn_id but their voucher_draws reference the funding
  // GYFTR card charge — resolve those too so the chain can be shown.
  const drawCardTxnIds = (o: Record<string, unknown>): string[] => {
    const draws = Array.isArray(o.voucher_draws) ? (o.voucher_draws as Array<{ cardTxnId?: string | null }>) : [];
    return [...new Set(draws.map((d) => d.cardTxnId).filter(Boolean) as string[])];
  };
  const txnIds = [
    ...new Set([
      ...(all.map((o) => o.txn_id).filter(Boolean) as string[]),
      ...all.flatMap(drawCardTxnIds),
    ]),
  ];
  const txnById = new Map<string, Record<string, unknown>>();
  const reviewTxns: ReviewQueueTxn[] = [];
  const batches: string[][] = [];
  for (let i = 0; i < txnIds.length; i += PAYMENT_BATCH_SIZE) batches.push(txnIds.slice(i, i + PAYMENT_BATCH_SIZE));
  for (let i = 0; i < batches.length; i += PAYMENT_BATCHES_IN_FLIGHT) {
    const payments = await Promise.all(batches.slice(i, i + PAYMENT_BATCHES_IN_FLIGHT).map(batch =>
      supabase.from("transactions").select("id, card_last4, amount_inr, txn_at, merchant, txn_type")
        .eq("user_id", user.id).in("id", batch)));
    for (const { data, error } of payments) {
      if (error) return NextResponse.json({ error: "Couldn't load payment links. Please retry." }, { status: 500 });
      for (const t of data ?? []) {
        txnById.set(t.id as string, t);
        reviewTxns.push({ ...t, user_id: user.id, amount_inr: Number(t.amount_inr), txn_type: t.txn_type as ReviewQueueTxn["txn_type"] });
      }
    }
  }
  const validIds = new Set(ordersWithValidReviewCharge(all.map(o => ({
    id: o.id as string,
    txn_id: o.txn_id as string | null,
    source: o.source as ReviewQueueOrder["source"],
    merchant_name: o.merchant_name as string | null,
    review_status: o.review_status as string | null,
    match_confidence: o.match_confidence as string | null,
    kind: o.kind as ReviewQueueOrder["kind"],
    total_amount: o.total_amount == null ? null : Number(o.total_amount),
    card_paid_amount: o.card_paid_amount == null ? null : Number(o.card_paid_amount),
    order_at: o.order_at as string,
  })), reviewTxns, user.id).map(o => o.id));
  for (const o of all) {
    if (o.txn_id && !validIds.has(o.id as string)) {
      o.txn_id = null;
      o.match_confidence = null;
      if (o.review_status !== "rejected") o.review_status = "unmatched";
    }
    o.txn = o.txn_id ? txnById.get(o.txn_id as string) ?? null : null;
    // For voucher-funded orders, the card that ultimately paid (via the voucher).
    const voucherTxnIds = drawCardTxnIds(o);
    const vctid = voucherTxnIds[0] ?? null;
    o.voucher_txn = vctid ? txnById.get(vctid) ?? null : null;
    o.voucher_txns = voucherTxnIds.map((id) => txnById.get(id)).filter(Boolean);
    o.voucher_amount = Array.isArray(o.voucher_draws)
      ? (o.voucher_draws as Array<{ amount?: number }>).reduce((s, d) => s + (d.amount ?? 0), 0)
      : 0;
  }

  return NextResponse.json({ orders: all, coverage: importedOrderCoverage(all) });
}
