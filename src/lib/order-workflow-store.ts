import type { SupabaseClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { planOrderWorkflow, WORKFLOW_ORDER_COLUMNS, WORKFLOW_TXN_COLUMNS, WORKFLOW_VOUCHER_COLUMNS, type WorkflowOrder, type WorkflowVoucher } from "./order-workflow";
import type { TxnLite } from "./order-match";
import { voucherIssuer } from "./voucher-match";
import { parseIshopBooking, type PortalBooking } from "./voucher-limits/limits";
import { fetchAllPaginated, type PageResult } from "./paginate";
import { nameInstamartCharges } from "./merchant-filer";
import { isMissingColumnError } from "./supabase/errors";

/** Always read all pages, in stable order, and fail closed on any read error. */
async function rows(client: SupabaseClient, userId: string, table: string, columns: string): Promise<Record<string, unknown>[]> {
  const result = await fetchAllPaginated((from, size) => client.from(table)
    .select(columns, from === 0 ? { count: "exact" } : undefined)
    .eq("user_id", userId).order("id").range(from, from + size - 1) as unknown as Promise<PageResult<Record<string, unknown>>>);
  if (table === "orders" && columns.includes("match_reviewed_at") && isMissingColumnError(result.error, "match_reviewed_at")) {
    return rows(client, userId, table, WORKFLOW_ORDER_COLUMNS);
  }
  if (result.error) throw new Error(`Couldn't read ${table}: ${result.error.message}`);
  return result.rows;
}
const number = (v: unknown) => v == null ? null : Number(v);

/** What each iShop voucher email says was ordered, when, and for how much. Read
 *  by the ids already in the ledger, so this stays a handful of small reads. */
async function ishopBookings(client: SupabaseClient, userId: string, vouchers: Record<string, unknown>[]): Promise<PortalBooking[]> {
  const ids = [...new Set(vouchers.filter(v => voucherIssuer(v) === "ishop").map(v => String(v.gmail_message_id)))].sort();
  const bookings: PortalBooking[] = [];
  for (let from = 0; from < ids.length; from += 100) {
    const { data, error } = await client.from("gmail_seen_messages").select("gmail_message_id,raw_from,raw_subject,raw_body")
      .eq("user_id", userId).in("gmail_message_id", ids.slice(from, from + 100));
    if (error) throw new Error(`Couldn't read iShop emails: ${error.message}`);
    for (const m of data ?? []) {
      const booking = parseIshopBooking({ id: m.gmail_message_id, from: m.raw_from ?? "", subject: m.raw_subject ?? "", body: m.raw_body ?? "" });
      if (booking) bookings.push(booking);
    }
  }
  return bookings.sort((a, b) => a.ordered_at.localeCompare(b.ordered_at) || a.id.localeCompare(b.id));
}
export async function readOrderWorkflow(client: SupabaseClient, userId: string) {
  const [orderRows, voucherRows, txnRows] = await Promise.all([
    rows(client, userId, "orders", WORKFLOW_ORDER_COLUMNS + ",match_reviewed_at"),
    rows(client, userId, "vouchers", WORKFLOW_VOUCHER_COLUMNS),
    rows(client, userId, "transactions", WORKFLOW_TXN_COLUMNS),
  ]);
  return {
    bookings: await ishopBookings(client, userId, voucherRows),
    databaseSnapshot: { orders: orderRows, vouchers: voucherRows, transactions: txnRows },
    orders: orderRows.map(o => ({ ...o, total_amount: number(o.total_amount), card_paid_amount: number(o.card_paid_amount), voucher_paid_amount: number(o.voucher_paid_amount) })) as WorkflowOrder[],
    vouchers: voucherRows.map(v => ({ ...v, face_value: Number(v.face_value) })) as WorkflowVoucher[],
    txns: txnRows.map(t => ({ ...t, amount_inr: Number(t.amount_inr) })) as TxnLite[],
  };
}
const ORDER_WRITES = ["txn_id", "match_confidence", "review_status", "duplicate_of", "card_paid_amount", "voucher_paid_amount", "voucher_brand_key", "payment_evidence", "voucher_draws"] as const;
const VOUCHER_WRITES = ["txn_id", "match_confidence"] as const;
function changes(before: Record<string, unknown>, after: Record<string, unknown>, fields: readonly string[]) {
  return Object.fromEntries(fields.filter(k => !isDeepStrictEqual(before[k] ?? null, after[k] ?? null)).map(k => [k, after[k]]));
}
export function prepareOrderWorkflow(snapshot: Awaited<ReturnType<typeof readOrderWorkflow>>) {
  const plan = planOrderWorkflow(snapshot);
  const orderBefore = new Map(snapshot.orders.map(o => [o.id, o]));
  const voucherBefore = new Map(snapshot.vouchers.map(v => [v.id, v]));
  const orderWrites = plan.orders.map(o => ({ id: o.id, before: orderBefore.get(o.id)!, patch: changes(orderBefore.get(o.id)!, o, ORDER_WRITES) })).filter(w => Object.keys(w.patch).length);
  const voucherWrites = plan.vouchers.map(v => ({ id: v.id, before: voucherBefore.get(v.id)!, patch: changes(voucherBefore.get(v.id)!, v, VOUCHER_WRITES) })).filter(w => Object.keys(w.patch).length);
  const fingerprint = createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
  return { ...plan, orderWrites, voucherWrites, fingerprint };
}

/** The same reviewable plan drives live sync, export imports and offline repair.
 * A database transaction locks and compares the full snapshot before writing.
 * Any stale data or failure rolls back the complete association plan.
 */
export async function reconcileOrderWorkflow(client: SupabaseClient, userId: string, apply = true, expectedFingerprint?: string) {
  const snapshot = await readOrderWorkflow(client, userId);
  const plan = prepareOrderWorkflow(snapshot);
  if (expectedFingerprint && plan.fingerprint !== expectedFingerprint) throw new Error("Order data changed since the preview. Run a fresh dry run before applying.");
  // The atomic RPC protects actual writes. Sending it an empty plan would
  // resend the entire ledger and lock all three tables without saving anything.
  if (!apply) return plan;
  if (plan.orderWrites.length === 0 && plan.voucherWrites.length === 0) {
    await nameInstamartCharges(client, userId, plan.orders, snapshot.txns);
    return plan;
  }
  const { error } = await client.rpc("apply_order_workflow", {
    p_user_id: userId,
    p_snapshot: snapshot.databaseSnapshot,
    p_order_changes: plan.orderWrites.map(({ id, patch }) => ({ id, patch })),
    p_voucher_changes: plan.voucherWrites.map(({ id, patch }) => ({ id, patch })),
  });
  if (error) throw new Error(`Payment matching wasn't saved: ${error.message}. Refresh and retry.`);
  await nameInstamartCharges(client, userId, plan.orders, snapshot.txns);
  return plan;
}
