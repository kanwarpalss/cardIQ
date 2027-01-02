import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isMissingColumnError } from "@/lib/supabase/errors";
import { isConfirmedPurchase, isProposedPurchase, ordersWithValidReviewCharge, type ReviewQueueOrder } from "@/lib/review-queue";
import { fetchAllPaginated, type PageResult } from "@/lib/paginate";
import { BILLED_COLUMNS, withBilledAmount } from "@/lib/billed-amount";

// Returns ALL transactions for the user (plus matched orders for the
// expand-row enrichment). Client filters/aggregates from this.
// Pages internally to avoid Supabase's 1000-row default limit.
//
// Migration tolerance: works before 012 (subcategory column) and before 011
// (orders table) by degrading — transactions come back without subcategory,
// orders come back empty. Core spend view must never depend on new migrations.

const TXN_COLUMNS = "id, card_last4, amount_inr, original_currency, original_amount, merchant, category, txn_at, txn_type, card_id, notes";

function dbNumber(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const userId = user.id;

  async function loadTransactions() {
    let optional: string[] = ["subcategory", ...BILLED_COLUMNS];
    const fetchPage = (from: number, pageSize: number) =>
      supabase.from("transactions").select([TXN_COLUMNS, ...optional].join(", "), from === 0 ? { count: "exact" } : undefined)
        .eq("user_id", userId).order("txn_at", { ascending: false }).order("id")
        .range(from, from + pageSize - 1) as unknown as Promise<PageResult<Record<string, unknown>>>;
    for (;;) {
      const result = await fetchAllPaginated(fetchPage);
      const missing = optional.find((column) => isMissingColumnError(result.error, column));
      if (!missing) return result;
      optional = optional.filter((column) => column !== missing);
    }
  }

  async function loadOrderLinks() {
    let columns = "id, source, kind, order_ref, merchant_name, total_amount, card_paid_amount, order_at, items, txn_id, match_confidence, review_status, duplicate_of";
    const fetchPage = (from: number, pageSize: number) =>
      supabase.from("orders").select(columns, from === 0 ? { count: "exact" } : undefined)
        .eq("user_id", userId).not("txn_id", "is", null).order("id")
        .range(from, from + pageSize - 1) as unknown as Promise<PageResult<Record<string, unknown>>>;
    // Read every linked order before choosing confirmed matches. Filtering
    // first would hide a charge claimed by both a pending and confirmed order.
    let result = await fetchAllPaginated(fetchPage);
    while (result.error) {
      const missing = ["card_paid_amount", "duplicate_of"].find(column =>
        columns.includes(column) && isMissingColumnError(result.error, column));
      if (!missing) return [];
      columns = columns.replace(`, ${missing}`, "");
      result = await fetchAllPaginated(fetchPage);
    }
    return result.rows;
  }

  const [txnResult, orders, voucherResult, { data: cards }, { data: settings }] = await Promise.all([
    loadTransactions(),
    loadOrderLinks(),
    fetchAllPaginated(async (from, pageSize) => supabase.from("vouchers")
      .select("id, brand, brand_key, face_value, txn_id", from === 0 ? { count: "exact" } : undefined)
      .eq("user_id", userId).not("txn_id", "is", null).order("id").range(from, from + pageSize - 1)),
    supabase.from("cards").select("id, last4, nickname, product_key, anniversary_date").eq("user_id", userId),
    supabase.from("user_settings").select("last_gmail_sync_at").eq("user_id", userId).single(),
  ]);
  if (txnResult.error) return NextResponse.json({ error: txnResult.error.message }, { status: 500 });
  const all = txnResult.rows;

  const normalizedOrderLinks: Array<Record<string, unknown> & ReviewQueueOrder> = orders.map((order) => ({
    ...order,
    id: order.id as string,
    txn_id: order.txn_id as string | null,
    source: order.source as ReviewQueueOrder["source"],
    merchant_name: order.merchant_name as string | null,
    review_status: order.review_status as string | null,
    match_confidence: order.match_confidence as string | null,
    kind: order.kind as "order" | "refund",
    total_amount: dbNumber(order.total_amount),
    card_paid_amount: dbNumber(order.card_paid_amount),
    order_at: order.order_at as string,
  }));
  const validLinkedOrders = ordersWithValidReviewCharge(
    normalizedOrderLinks,
    all.map((txn) => ({
      id: txn.id as string,
      user_id: user.id,
      merchant: txn.merchant as string | null,
      amount_inr: dbNumber(txn.amount_inr) ?? Number.NaN,
      txn_at: txn.txn_at as string,
      txn_type: txn.txn_type as "debit" | "credit",
    })),
    user.id
  );
  const status = (order: (typeof validLinkedOrders)[number]) => ({
    kind: order.kind,
    review_status: order.review_status as string | null,
    duplicate_of: order.duplicate_of as string | null,
  });
  const validOrders = validLinkedOrders.filter(order => isConfirmedPurchase(status(order)));

  return NextResponse.json({
    // Only now: the order checks above compare receipts with what the alert said.
    transactions: all.map(withBilledAmount),
    orders: validOrders,
    // Kept apart from orders, so nothing counts or renames by a guess.
    proposals: validLinkedOrders.filter(order => isProposedPurchase(status(order))),
    vouchers: voucherResult.rows,
    cards: cards || [],
    last_sync: settings?.last_gmail_sync_at ?? null,
  });
}
