import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isMissingColumnError, isMissingTableError } from "@/lib/supabase/errors";
import { summarizeVoucherLedger, type LedgerOrder } from "@/lib/voucher-ledger";
import { fetchAllPaginated, type PageResult } from "@/lib/paginate";
import { withoutRepeats, type RepeatableVoucher } from "@/lib/voucher-repeats";
import { optionalVoucherText, parseSavedVoucher, VOUCHER_BULK_LIMIT, type SavedVoucher } from "@/lib/voucher-wallet";

// GET /api/vouchers — the Gyftr voucher ledger (V2 feature C).
//
// Every voucher KP has bought (via Gyftr/SmartBuy), with:
//   • what it's for (brand, face value, code, expiry);
//   • the card charge that funded it (card ••last4, amount paid, date) — the
//     price paid to Gyftr, usually LESS than face value (the reward discount);
//   • how much has been spent from it and how much is LEFT — computed from the
//     drawdowns recorded on orders.voucher_draws (summarizeVoucherLedger).
//
// This is the "which vouchers did I buy, and what's the balance?" screen. The
// data has always existed (populated by the order sync / reconcile-voucher-
// ledger.ts); this route is simply the window onto it. Read-only.
//
// Migration tolerance: no vouchers table (015 not run) → a clear notice, not a
// crash. Missing orders table (011) → vouchers still render, just with no
// drawdown detail (every voucher reads as full).

const PAGE = 1000;
const PURCHASE_COLUMNS = "id, code, brand, brand_key, face_value, purchased_at, valid_till, txn_id, funding_source, gmail_message_id";
const PURCHASE_WALLET_COLUMNS = "wallet_starred,wallet_status,wallet_notes";
const SAVED_COLUMNS = "id,brand,title,voucher_type,quantity,value_inr,expires_on,card_id,granted_by,code,status,notes,created_at,updated_at";
const SAVED_WALLET_COLUMNS = "wallet_starred,wallet_reviewed";
const respond = (body: unknown, status = 200) => NextResponse.json(body, {
  status, headers: { "Cache-Control": "private, no-store" },
});
const uuid = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
const kinds = ["purchased", "saved"] as const;
type UsageTarget = { kind: (typeof kinds)[number]; id: string };
const editableStatuses = ["used", "unused"];

function isUsageTarget(value: unknown): value is UsageTarget {
  if (value === null || typeof value !== "object") return false;
  const target = value as Partial<UsageTarget>;
  return (target.kind === "purchased" || target.kind === "saved") && uuid(target.id);
}

async function bulkUsage(client: Awaited<ReturnType<typeof createClient>>, userId: string, body: {
  targets?: unknown; value?: unknown;
}) {
  if (body.value !== "used" && body.value !== "unused" || !Array.isArray(body.targets) ||
      !body.targets.length || body.targets.length > VOUCHER_BULK_LIMIT || !body.targets.every(isUsageTarget)) {
    return respond({ error: "Choose the vouchers and a valid usage status." }, 400);
  }
  const targets: UsageTarget[] = body.targets;
  const status = body.value;
  const results = await Promise.allSettled(kinds.map(async kind => {
    const ids = [...new Set(targets.filter(target => target.kind === kind).map(target => target.id.toLowerCase()))];
    if (!ids.length) return [];
    const saved = kind === "saved";
    const fields = saved ? { status, wallet_reviewed: true, updated_at: new Date().toISOString() } : { wallet_status: status };
    const update = client.from(saved ? "perk_vouchers" : "vouchers").update(fields).eq("user_id", userId).in("id", ids);
    const { data, error } = await (saved ? update.in("status", editableStatuses) : update).select("id");
    if (error) throw error;
    return (data ?? []).map(row => ({ kind, id: row.id as string }));
  }));
  // The two tables are written separately. State exactly which rows saved so
  // a partial failure can be retried without touching successes again.
  const updated = results.flatMap(result => result.status === "fulfilled" ? result.value : []);
  const savedKeys = new Set(updated.map(target => `${target.kind}:${target.id}`));
  const skipped = [...new Set(targets.map(target => `${target.kind}:${target.id.toLowerCase()}`))]
    .filter(key => !savedKeys.has(key)).length;
  const failed = results.some(result => result.status === "rejected");
  return respond({ updated, skipped, error: failed ? "Some voucher changes couldn’t be saved." : null }, updated.length ? 200 : failed ? 503 : 409);
}

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  // The first page's exact count (only requested on that page) tells
  // fetchAllPaginated how many more pages exist, so they can all be fetched
  // in parallel instead of one round-trip at a time (2026-09-04, same fix
  // already applied to /api/transactions/all and /api/orders).

  // 1) Vouchers.
  const fetchVouchers = (columns: string) => fetchAllPaginated((from, size) => supabase
      .from("vouchers")
      .select(columns, from === 0 ? { count: "exact" } : undefined)
      .eq("user_id", user.id)
      .order("purchased_at", { ascending: false })
      .order("id")
      .range(from, from + size - 1) as unknown as Promise<PageResult<Record<string, unknown>>>, PAGE);
  const fetchSaved = (columns: string) => fetchAllPaginated((from, size) => supabase
    .from("perk_vouchers").select(columns, from === 0 ? { count: "exact" } : undefined)
    .eq("user_id", user.id).order("id").range(from, from + size - 1) as unknown as Promise<PageResult<SavedVoucher>>, PAGE);

  let [voucherResult, savedResult] = await Promise.all([
    fetchVouchers(`${PURCHASE_COLUMNS},${PURCHASE_WALLET_COLUMNS}`),
    fetchSaved(`${SAVED_COLUMNS},${SAVED_WALLET_COLUMNS}`),
  ]);
  const walletReady = !PURCHASE_WALLET_COLUMNS.split(",").some(col => isMissingColumnError(voucherResult.error, col));
  const savedWalletReady = !SAVED_WALLET_COLUMNS.split(",").some(col => isMissingColumnError(savedResult.error, col));
  if (!walletReady) voucherResult = await fetchVouchers(PURCHASE_COLUMNS);
  if (!savedWalletReady) savedResult = await fetchSaved(SAVED_COLUMNS);
  if (voucherResult.error) {
    if (isMissingTableError(voucherResult.error)) {
      return NextResponse.json({ error: "missing_vouchers_table", vouchers: [] }, { status: 400 });
    }
    return respond({ error: "Couldn’t load purchased vouchers. Please retry.", vouchers: [] }, 503);
  }
  const savedAvailable = !isMissingTableError(savedResult.error);
  if (savedResult.error && savedAvailable) {
    return respond({ error: "Couldn’t load saved vouchers. Please retry.", vouchers: [] }, 503);
  }
  const voucherRows = withoutRepeats(voucherResult.rows as (Record<string, unknown> & RepeatableVoucher)[]);

  // 2) Orders that drew from vouchers (for the drawdown math + "spent at").
  //    Missing orders table just means no drawdown detail — degrade to [].
  const fetchOrderDrawPage = (from: number, pageSize: number) =>
    supabase
      .from("orders")
      .select("id, source, merchant_name, order_at, voucher_draws", from === 0 ? { count: "exact" } : undefined)
      .eq("user_id", user.id)
      .order("id")
      .range(from, from + pageSize - 1) as unknown as Promise<PageResult<Record<string, unknown>>>;

  const orderDrawResult = await fetchAllPaginated(fetchOrderDrawPage, PAGE);
  if (orderDrawResult.error && !isMissingTableError(orderDrawResult.error) && !isMissingColumnError(orderDrawResult.error, "voucher_draws")) {
    return respond({ error: "Couldn’t check voucher use. Please retry.", vouchers: [] }, 503);
  }
  const orderRows = orderDrawResult.rows;

  const ledgerOrders: LedgerOrder[] = orderRows.map((o) => ({
    id: String(o.id),
    merchant: (o.merchant_name as string) || (o.source as string) || "Unknown",
    orderAt: String(o.order_at ?? ""),
    draws: Array.isArray(o.voucher_draws)
      ? (o.voucher_draws as Array<{ voucherId?: string; amount?: number; evidence?: string }>)
          .filter((d) => d && typeof d.voucherId === "string")
          .map((d) => ({ voucherId: d.voucherId as string, amount: Number(d.amount), evidence: d.evidence }))
      : [],
  }));

  const summary = summarizeVoucherLedger(
    voucherRows.map((v) => ({ id: String(v.id), faceValue: Number(v.face_value) })),
    ledgerOrders
  );

  // 3) The funding card charge for each voucher (txn_id → card + amount + date).
  const txnIds = [...new Set(voucherRows.map((v) => v.txn_id).filter(Boolean) as string[])];
  const txnById = new Map<string, Record<string, unknown>>();
  for (let i = 0; i < txnIds.length; i += PAGE) {
    const { data } = await supabase
      .from("transactions")
      .select("id, card_last4, amount_inr, txn_at")
      .eq("user_id", user.id)
      .in("id", txnIds.slice(i, i + PAGE));
    for (const t of data ?? []) txnById.set(t.id as string, t);
  }

  const vouchers = voucherRows.map((v) => {
    const s = summary.get(String(v.id)) ?? { drawn: 0, remaining: Number(v.face_value), spends: [] };
    const txn = v.txn_id ? txnById.get(v.txn_id as string) ?? null : null;
    // "Likely" = every drawdown on this voucher is a best-effort FIFO guess (no
    // receipt/verification behind any of them). The UI dims such a balance so KP
    // knows it's an estimate worth confirming, not a settled fact.
    const likely = s.drawn > 0 && s.spends.length > 0 && s.spends.every((sp) => sp.evidence === "inferred_fifo");
    return {
      id: v.id,
      brand: v.brand,
      brand_key: v.brand_key,
      code: v.code,
      face_value: Number(v.face_value),
      purchased_at: v.purchased_at,
      valid_till: v.valid_till,
      funding_source: v.funding_source ?? "card",
      drawn: s.drawn,
      remaining: s.remaining,
      likely,
      spends: s.spends,
      wallet_starred: v.wallet_starred ?? false,
      wallet_status: v.wallet_status ?? null,
      wallet_notes: v.wallet_notes ?? null,
      source_url: typeof v.gmail_message_id === "string" && /^[0-9a-f]+$/i.test(v.gmail_message_id)
        ? `https://mail.google.com/mail/u/0/#all/${v.gmail_message_id}`
        : null,
      funding_txn: txn
        ? { card_last4: txn.card_last4, amount_inr: Number(txn.amount_inr), txn_at: txn.txn_at }
        : null,
    };
  });

  return respond({ vouchers, savedVouchers: savedResult.rows, walletReady, savedWalletReady, savedAvailable });
}

export async function POST(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return respond({ error: "Sign in to add a voucher." }, 401);
  const body = await req.json().catch(() => null);
  const fields = parseSavedVoucher(body?.voucher);
  const id = body?.id;
  if (!uuid(id) || !fields) return respond({ error: "Check the voucher name, date, quantity and value." }, 400);
  const { error } = await supabase.from("perk_vouchers").upsert(
    { ...fields, id, user_id: user.id, source: "manual" },
    { onConflict: "id", ignoreDuplicates: true },
  );
  if (error) return respond({ error: "Couldn’t add the voucher. Please retry." }, 503);
  const saved = await supabase.from("perk_vouchers").select("id").eq("id", id).eq("user_id", user.id).maybeSingle();
  return saved.data ? respond({ id }, 201) : respond({ error: "Couldn’t read the saved voucher. Please retry." }, 503);
}

export async function PATCH(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return respond({ error: "Sign in to update a voucher." }, 401);
  const body = await req.json().catch(() => null);
  if (body?.action === "bulk-usage") return bulkUsage(supabase, user.id, body);
  if (!uuid(body?.id) || (body.kind !== "purchased" && body.kind !== "saved")) {
    return respond({ error: "Choose a voucher to update." }, 400);
  }
  const purchased = body.kind === "purchased";
  let fields: Record<string, unknown> | null = null;
  if (body.action === "star" && typeof body.value === "boolean") {
    fields = { wallet_starred: body.value };
  } else if (body.action === "usage" && (body.value === "used" || body.value === "unused" || purchased && body.value === null)) {
    fields = purchased ? { wallet_status: body.value } : { status: body.value, wallet_reviewed: true };
  } else if (body.action === "notes" && purchased && Object.hasOwn(body, "value")) {
    const notes = optionalVoucherText(body.value, 500);
    if (notes !== undefined) fields = { wallet_notes: notes };
  } else if (body.action === "edit" && !purchased) {
    fields = parseSavedVoucher(body.value);
  }
  if (!fields) return respond({ error: "Choose a valid change for this voucher." }, 400);
  if (!purchased) fields.updated_at = new Date().toISOString();
  const update = supabase.from(purchased ? "vouchers" : "perk_vouchers").update(fields)
    .eq("user_id", user.id).eq("id", body.id);
  const result = await (!purchased && body.action === "usage" ? update.in("status", editableStatuses) : update)
    .select("id").maybeSingle();
  if (result.error) return respond({ error: "Couldn’t save the voucher change. Please retry." }, 503);
  return result.data ? respond({ id: result.data.id }) : respond({ error: "That voucher is no longer available." }, 404);
}

export async function DELETE(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return respond({ error: "Sign in to remove a saved voucher." }, 401);
  const id = new URL(req.url).searchParams.get("id");
  if (!uuid(id)) return respond({ error: "Choose a saved voucher to remove." }, 400);
  const { error } = await supabase.from("perk_vouchers").delete().eq("user_id", user.id).eq("id", id);
  return error ? respond({ error: "Couldn’t remove the saved voucher. Please retry." }, 503) : respond({ ok: true });
}
