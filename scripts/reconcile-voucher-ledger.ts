/**
 * Rebuild the complete Gyftr → voucher → merchant-order ledger from stored
 * email bodies and transactions. No Gmail calls.
 *
 * READ-ONLY by default. `--apply` reparses voucher/payment evidence, rematches
 * Gyftr purchase batches, transfers gateway claims for proven split payments,
 * clears legacy heuristic draws, and writes the evidence-backed result.
 */
import { readFileSync } from "fs";
import { join } from "path";
for (const line of readFileSync(join(process.cwd(), ".env.local"), "utf8").split("\n")) {
  const m = /^\s*([A-Z_]+)\s*=\s*(.*)\s*$/.exec(line);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

import { createClient } from "@supabase/supabase-js";
import { parseGyftrVouchers } from "../src/lib/parsers/orders/gyftr";
import { parseOrderEmail, type OrderSource } from "../src/lib/parsers/orders/registry";
import { type TxnLite } from "../src/lib/order-match";
import { matchVoucherBatchToCharge } from "../src/lib/voucher-match";
import { normalizeBrand } from "../src/lib/voucher-bridge";
import { isRepeat, withoutRepeats } from "../src/lib/voucher-repeats";
import { planOrderWorkflow, WORKFLOW_ORDER_COLUMNS, type WorkflowOrder } from "../src/lib/order-workflow";
import { reconcileOrderWorkflow } from "../src/lib/order-workflow-store";

const APPLY = process.argv.includes("--apply");
const PAGE = 1000;
async function pages(s: any, table: string, columns: string): Promise<any[]> {
  const all: any[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await s.from(table).select(columns).range(from, from + PAGE - 1);
    if (error) throw error;
    if (!data?.length) break;
    all.push(...data);
    if (data.length < PAGE) break;
  }
  return all;
}

async function main() {
  const s = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  const [seen, txRows, initialOrders] = await Promise.all([
    pages(s, "gmail_seen_messages", "user_id, gmail_message_id, raw_subject, raw_body, raw_from, internal_date"),
    pages(s, "transactions", "id, user_id, amount_inr, txn_at, merchant, txn_type"),
    pages(s, "orders", `user_id,${WORKFLOW_ORDER_COLUMNS}`),
  ]);
  const userIds = new Set(initialOrders.map(o => o.user_id));
  if (userIds.size !== 1) throw new Error("Historical reparse requires exactly one account; no data was changed.");
  const userId = initialOrders[0]?.user_id;
  if (!userId) throw new Error("No user data found.");
  const txns: TxnLite[] = txRows.filter((t) => t.user_id === userId).map((t) => ({ ...t, amount_inr: Number(t.amount_inr) }));

  // 1) Reparse every Gyftr issuance, including legacy table/bulk formats.
  const parsedBatches = seen
    .filter((m) => m.user_id === userId && /@gyftr\.com/i.test(m.raw_from ?? ""))
    .map((m) => ({
      messageId: m.gmail_message_id,
      purchasedAt: new Date(Number(m.internal_date)).toISOString(),
      subject: m.raw_subject ?? "",
      vouchers: parseGyftrVouchers(m.raw_subject ?? "", m.raw_body ?? "", ""),
    }))
    .filter((b) => b.vouchers.length > 0)
    .sort((a, b) => a.purchasedAt.localeCompare(b.purchasedAt));

  if (APPLY) {
    const parsedRows = parsedBatches.flatMap((b) => b.vouchers.map((v) => ({
        user_id: userId, gmail_message_id: b.messageId, code: v.code ?? null,
        brand: v.brand, brand_key: normalizeBrand(v.brand), face_value: v.faceValue,
        purchased_at: b.purchasedAt, valid_till: v.validTill ?? null, raw_subject: b.subject,
      })));
    // Refresh rows this email already owns, and add only codes nobody has saved.
    const stored = (await pages(s, "vouchers", "user_id, gmail_message_id, code, brand_key, face_value, purchased_at")).filter((v) => v.user_id === userId);
    const ownRows = new Set(stored.map((v) => `${v.gmail_message_id}|${v.code}`));
    const firstRows = withoutRepeats(parsedRows.map((row, i) => ({ ...row, id: String(i) })))
      .map((row) => parsedRows[Number(row.id)])
      .filter((row) => ownRows.has(`${row.gmail_message_id}|${row.code}`) || !isRepeat(row, stored));
    for (let i = 0; i < firstRows.length; i += 200) {
      const { error } = await s.from("vouchers").upsert(firstRows.slice(i, i + 200), { onConflict: "user_id,gmail_message_id,code" });
      if (error) throw new Error(`voucher upsert batch ${i}: ${error.message}`);
    }
  }

  let voucherRows = APPLY
    ? await pages(s, "vouchers", "id, user_id, gmail_message_id, code, brand_key, face_value, purchased_at, txn_id")
    : parsedBatches.flatMap((b) => b.vouchers.map((v) => ({
        id: `${b.messageId}:${v.code}`, user_id: userId, gmail_message_id: b.messageId,
        code: v.code, brand_key: normalizeBrand(v.brand), face_value: v.faceValue,
        purchased_at: b.purchasedAt, txn_id: null,
      })));
  // Resent emails repeat a voucher; only its first row is spendable money.
  voucherRows = withoutRepeats(voucherRows.filter((v) => v.user_id === userId));
  const parsedKeys = new Set(parsedBatches.flatMap((b) => b.vouchers.map((v) => `${b.messageId}\u0000${v.code ?? ""}`)));
  const staleMalformed = voucherRows.filter((v) =>
    /clickhere|redemptionsteps/i.test(v.brand_key ?? "") &&
    !parsedKeys.has(`${v.gmail_message_id}\u0000${v.code ?? ""}`)
  );
  if (APPLY && staleMalformed.length) {
    const { error } = await s.from("vouchers").delete().eq("user_id", userId).in("id", staleMalformed.map((v) => v.id));
    if (error) throw new Error(`stale malformed voucher cleanup: ${error.message}`);
    const staleIds = new Set(staleMalformed.map((v) => v.id));
    voucherRows = voucherRows.filter((v) => !staleIds.has(v.id));
  }
  // Only Gyftr batches are re-matched here. iShop vouchers and Amazon Pay gift
  // cards are funded differently, and this matcher would wipe their links.
  const gyftrMessages = new Set(parsedBatches.map((b) => b.messageId));
  const rowsByMessage = new Map<string, any[]>();
  for (const v of voucherRows.filter((row) => gyftrMessages.has(row.gmail_message_id))) {
    const list = rowsByMessage.get(v.gmail_message_id) ?? [];
    list.push(v); rowsByMessage.set(v.gmail_message_id, list);
  }

  // Fresh batch plan. Transactions claimed by ordinary orders remain reserved;
  // Gyftr descriptors are reserved for vouchers by construction.
  const orderClaims = new Set(initialOrders.filter((o) => o.user_id === userId && o.txn_id).map((o) => o.txn_id as string));
  for (const t of txns) if (/gyftr/i.test(t.merchant ?? "")) orderClaims.delete(t.id);
  const used = new Set(orderClaims);
  let matchedBatches = 0, matchedVouchers = 0;
  const batchPlans: Array<{ messageId: string; batch: any[]; match: ReturnType<typeof matchVoucherBatchToCharge> }> = [];
  for (const [messageId, batch] of [...rowsByMessage].sort((a, b) => String(a[1][0].purchased_at).localeCompare(String(b[1][0].purchased_at)))) {
    const match = matchVoucherBatchToCharge({
      faceValue: batch.reduce((sum, v) => sum + Number(v.face_value), 0),
      purchasedAt: batch[0].purchased_at, voucherCount: batch.length,
    }, txns, used);
    for (const v of batch) v.txn_id = match?.txnId ?? null;
    if (match) { used.add(match.txnId); matchedBatches++; matchedVouchers += batch.length; }
    batchPlans.push({ messageId, batch, match });
  }
  if (APPLY) {
    for (let i = 0; i < batchPlans.length; i += 20) {
      await Promise.all(batchPlans.slice(i, i + 20).map(async ({ messageId, batch, match }) => {
        const { error } = await s.from("vouchers").update({
          txn_id: match?.txnId ?? null, match_confidence: match?.confidence ?? null,
          matched_at: match ? new Date().toISOString() : null,
        }).eq("user_id", userId).in("id", batch.map((v) => v.id));
        if (error) throw new Error(`voucher match ${messageId}: ${error.message}`);
      }));
    }
  }

  // 2) Reparse stored order bodies for explicit payment portions.
  const seenById = new Map(seen.filter((m) => m.user_id === userId).map((m) => [m.gmail_message_id, m]));
  const orders = initialOrders.filter((o) => o.user_id === userId).map((o) => ({ ...o }));
  let explicitSplits = 0;
  const paymentPatches: Array<{ id: string; patch: Record<string, unknown> }> = [];
  for (const o of orders) {
    const mail = seenById.get(o.gmail_message_id);
    if (!mail) continue;
    const parsed = parseOrderEmail(mail.raw_from ?? "", mail.raw_subject ?? "", mail.raw_body ?? "", "");
    if (!parsed) continue;
    // Human-confirmed splits are immutable: KP verified the voucher/card
    // breakdown by hand, so a reparse must NEVER overwrite it (or the total it
    // was verified against). "manual" is the top evidence tier (2026-07-26).
    if (o.payment_evidence === "manual") continue;
    // A merchant email may omit payment methods entirely (Birkenstock). Keep a
    // previously proven inference unless the parser now has explicit evidence;
    // otherwise an idempotent rebuild would erase its own result.
    if (o.payment_evidence === "inferred_split" && parsed.voucher_paid_amount == null) continue;
    const before = JSON.stringify([
      Number(o.total_amount ?? 0), Number(o.card_paid_amount ?? 0), Number(o.voucher_paid_amount ?? 0),
      o.voucher_brand_key ?? null, o.payment_evidence ?? null,
    ]);
    o.total_amount = parsed.total_amount ?? o.total_amount;
    o.card_paid_amount = parsed.card_paid_amount ?? null;
    o.voucher_paid_amount = parsed.voucher_paid_amount ?? null;
    o.voucher_brand_key = parsed.voucher_brand ? normalizeBrand(parsed.voucher_brand) : null;
    o.payment_evidence = (parsed.voucher_paid_amount ?? 0) > 0 ? "email" : null;
    if (Number(o.voucher_paid_amount) > 0) explicitSplits++;
    const patch = {
        total_amount: o.total_amount, card_paid_amount: o.card_paid_amount,
        voucher_paid_amount: o.voucher_paid_amount, voucher_brand_key: o.voucher_brand_key,
        payment_evidence: o.payment_evidence,
      };
    const after = JSON.stringify([
      Number(o.total_amount ?? 0), Number(o.card_paid_amount ?? 0), Number(o.voucher_paid_amount ?? 0),
      o.voucher_brand_key ?? null, o.payment_evidence ?? null,
    ]);
    if (before !== after) paymentPatches.push({ id: o.id, patch });
  }
  if (APPLY) {
    for (let i = 0; i < paymentPatches.length; i += 20) {
      await Promise.all(paymentPatches.slice(i, i + 20).map(async ({ id, patch }) => {
        const { error } = await s.from("orders").update(patch).eq("id", id).eq("user_id", userId);
        if (error) throw new Error(`order payment reparse ${id}: ${error.message}`);
      }));
    }
  }

  // Association and voucher inference use exactly the production planner.
  const result = APPLY ? await reconcileOrderWorkflow(s, userId) : planOrderWorkflow({
    orders: orders.map(o => ({ ...o,
      total_amount: o.total_amount == null ? null : Number(o.total_amount),
      card_paid_amount: o.card_paid_amount == null ? null : Number(o.card_paid_amount),
      voucher_paid_amount: o.voucher_paid_amount == null ? null : Number(o.voucher_paid_amount),
    })) as WorkflowOrder[],
    vouchers: voucherRows.map(v => ({ ...v, face_value: Number(v.face_value), match_confidence: null })),
    txns,
  });
  console.log(JSON.stringify({ mode: APPLY ? "applied" : "dry-run", gyftrEmails: parsedBatches.length,
    vouchersParsed: parsedBatches.reduce((sum, b) => sum + b.vouchers.length, 0), matchedBatches,
    matchedVouchers, explicitSplits, ...result.stats,
    note: "Historical parsing preview uses reconstructed voucher IDs; use sync-orders-offline for an exact persisted association preview.",
  }, null, 2));
}
main().catch((e) => { console.error(e); process.exit(1); });
