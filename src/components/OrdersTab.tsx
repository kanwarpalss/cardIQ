"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useOrdersAll, refreshOrdersAll } from "@/lib/orders-cache";
import { refreshTransactionsAll } from "@/lib/transactions-cache";
import OrderCoverage from "./OrderCoverage";
import { paymentPortions } from "@/lib/payment-portions";
import { orderDisplay } from "@/lib/order-display";
import { orderSourceLabel } from "@/lib/order-source-label";
import { Alert } from "./HideAlert";

// Orders tab (V2 feature C) — the standalone ledger: EVERYTHING you've bought,
// with item detail, cost and merchant, independent of how you paid. Card-matched
// or not, it lives here — so voucher-paid Amazon/Swiggy orders (bought via
// gyftr etc.) that never marry a card charge still have a home. This is the
// "what I bought" source of truth; the Spend tab is "what I paid".

type Item = { name: string; qty?: number | null; price?: number | null };
type LedgerTxn = { card_last4: string; amount_inr: number | string; txn_at: string; merchant: string | null };
type DrawEvidence = "manual" | "email" | "inferred_split" | "inferred_fifo";
type VoucherDraw = { voucherId: string; amount: number; cardTxnId?: string | null; evidence?: DrawEvidence };
type Order = {
  id: string;
  source: string;
  kind: "order" | "refund";
  order_ref: string | null;
  merchant_name: string | null;
  total_amount: number | string | null;
  order_at: string;
  items: Item[];
  txn_id: string | null;
  match_confidence: "high" | "medium" | "low" | null;
  review_status?: "unmatched" | "pending" | "confirmed" | "rejected" | null;
  raw_subject: string | null;
  txn: LedgerTxn | null;
  voucher_draws?: VoucherDraw[] | null;
  voucher_txn?: LedgerTxn | null; // the card charge that funded the voucher
  voucher_amount?: number | null; // total drawn from vouchers for this order
  card_paid_amount?: number | string | null;
  voucher_paid_amount?: number | string | null;
  voucher_brand_key?: string | null;
  payment_evidence?: "manual" | "email" | "inferred_split" | null;
  duplicate_of?: string | null;   // same purchase, reported by another entity
};

/** Paid from a voucher balance (traced order → voucher → card charge). */
function isVoucherFunded(o: Order): boolean {
  return Array.isArray(o.voucher_draws) && o.voucher_draws.length > 0;
}

/** KP verified this order's split by hand — the strongest evidence we hold. */
function isManuallyVerified(o: Order): boolean {
  return o.payment_evidence === "manual" || (o.voucher_draws ?? []).some((d) => d.evidence === "manual");
}

/** Voucher attribution we're only INFERRING (best-effort FIFO), not confirming.
 *  True when every draw is an inferred_fifo guess — the UI shows "likely", and
 *  these are the orders worth asking KP to verify. */
function isLikelyVoucher(o: Order): boolean {
  const draws = o.voucher_draws ?? [];
  return draws.length > 0 && draws.every((d) => d.evidence === "inferred_fifo") && !isManuallyVerified(o);
}

/** A duplicate report of another order's purchase (gateway/shipper vs merchant). */
function isDuplicate(o: Order): boolean {
  return !!o.duplicate_of;
}

const PAGE = 10;
const EIGHT_YEARS_DAYS = 365 * 8;
const fmt = (n: number | string | null | undefined) =>
  n == null ? "—" : "₹" + Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 });
const day = (s: string) => new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const voucherLabel = (key: string) => key.split(/[\s_-]+/).map((part) =>
  part ? part[0].toUpperCase() + part.slice(1) : part
).join(" ");

type LinkFilter = "all" | "linked" | "unlinked";

/** Is this order settled against a card charge? A confirmed match, or (pre-014,
 *  when review_status is absent) any order that still carries a txn. A 'pending'
 *  match is deliberately NOT "linked" yet — it awaits review; 'rejected' has no
 *  txn at all. */
function isCardLinked(o: Order): o is Order & { txn: LedgerTxn } {
  return !!o.txn && o.review_status !== "pending" && o.review_status !== "rejected";
}

/** Where this order sits relative to a card charge — the ledger's link badge. */
function LinkBadge({ o }: { o: Order }) {
  const chip = "text-2xs px-1.5 py-0.5 rounded-md border whitespace-nowrap";
  if (isDuplicate(o)) {
    return <span className={`${chip} text-mist/80 border-rim bg-raised`} title="Same purchase, reported by another entity (gateway/shipper)">⧉ duplicate</span>;
  }
  // Human-verified split — the strongest badge; green like a confirmed card link.
  if (isManuallyVerified(o)) {
    return <span className={`${chip} text-emerald border-emerald/30 bg-emerald/5`} title="You verified this order's voucher + card split by hand">✓ verified{isCardLinked(o) ? ` ••${o.txn.card_last4}` : ""}</span>;
  }
  if (isCardLinked(o) && isVoucherFunded(o)) {
    return <span className={`${chip} text-amber border-amber/30 bg-amber/5`}>◈ split ••{o.txn.card_last4}</span>;
  }
  if (isCardLinked(o)) {
    return <span className={`${chip} text-emerald border-emerald/30 bg-emerald/5`}>✓ card ••{o.txn.card_last4}</span>;
  }
  if (isVoucherFunded(o)) {
    // A best-effort FIFO guess reads "likely" (hollow ◇, dimmed) so it never
    // masquerades as certainty; a receipt/split-backed draw reads confident (◈).
    if (isLikelyVoucher(o)) {
      return <span className={`${chip} text-amber border-amber/20 bg-amber/[0.03]`} title="Best-effort match — tap to verify">◇ likely voucher</span>;
    }
    return <span className={`${chip} text-amber border-amber/30 bg-amber/5`}>◈ voucher{o.voucher_txn ? ` ••${o.voucher_txn.card_last4}` : ""}</span>;
  }
  if (o.review_status === "pending" && o.txn) {
    return <span className={`${chip} text-gold border-gold/30 bg-gold/5`}>≈ review pending</span>;
  }
  return <span className={`${chip} text-mist/80 border-rim bg-raised`}>unlinked</span>;
}

// "" → null (unset); a valid non-negative amount → the number; anything else →
// NaN, which the caller rejects. Keeps the verify form from writing junk.
const num = (s: string): number | null => {
  const t = s.trim();
  if (!t) return null;
  const n = Number(t.replace(/,/g, ""));
  return Number.isFinite(n) && n >= 0 ? n : NaN;
};

/**
 * Verify how this order was actually paid — the human-confirmed split KP alone
 * knows (the receipt rarely says). Writes payment_evidence="manual", the top
 * tier: the reconcile then draws these vouchers first and never overwrites it.
 * The voucher family is auto-derived from the merchant, so KP only enters money.
 */
function VerifyPayment({ order, onSaved }: { order: Order; onSaved: () => void }) {
  const total = order.total_amount == null ? null : Number(order.total_amount);
  const already = isManuallyVerified(order);
  const [open, setOpen]     = useState(false);
  const [voucher, setVoucher] = useState("");
  const [card, setCard]     = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr]       = useState<string | null>(null);

  function begin() {
    // Prefill with the best current guess so KP nudges rather than types from 0.
    const v = order.voucher_paid_amount ?? order.voucher_amount ?? null;
    const c = order.card_paid_amount ?? (total != null && v != null ? Math.round((total - Number(v)) * 100) / 100 : null);
    setVoucher(v == null ? "" : String(v));
    setCard(c == null || Number(c) <= 0 ? "" : String(c));
    setErr(null);
    setOpen(true);
  }

  async function save(clear = false) {
    const v = clear ? null : num(voucher);
    const c = clear ? null : num(card);
    if (Number.isNaN(v) || Number.isNaN(c)) { setErr("Enter valid amounts (₹, no letters)."); return; }
    setSaving(true); setErr(null);
    try {
      const res = await fetch("/api/orders/payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: order.id, voucherPaidAmount: v, cardPaidAmount: c, totalAmount: total ?? undefined }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) { setErr(json?.message || json?.error || "Save failed"); return; }
      if (json.warning) { setErr(json.warning); onSaved(); return; }
      setOpen(false);
      onSaved();
    } catch { setErr("Couldn't reach the server. Try again."); }
    finally { setSaving(false); }
  }

  if (!open) {
    return (
      <button onClick={begin}
        className="text-2xs px-2 py-1 rounded-md border border-rim text-mist/60 hover:text-gold hover:border-gold/30 transition-all">
        {already ? "✎ Edit verified split" : "✎ Verify payment"}
      </button>
    );
  }

  let previewError: string | null = null;
  let sum = 0;
  try { const parts = paymentPortions(total, num(voucher), num(card)); sum = parts.voucher + parts.card; }
  catch (e) { previewError = e instanceof Error ? e.message : "Check the amounts."; }

  return (
    <div className="rounded-lg border border-gold/25 bg-ink/60 p-3 space-y-2.5 max-w-md">
      <div className="text-2xs text-mist/60">
        How was this <span className="text-mist/90 font-medium">{fmt(total)}</span> order paid? Leave one portion blank to calculate the remainder.
      </div>
      <div className="flex items-center gap-2">
        <label className="text-2xs text-mist/55 w-24 shrink-0">Voucher ₹</label>
        <input value={voucher} onChange={(e) => setVoucher(e.target.value)} inputMode="decimal" placeholder="0"
          className="flex-1 bg-ink border border-rim rounded px-2 py-1 text-xs text-mist tabular-nums focus:border-gold/40 outline-none" />
      </div>
      <div className="flex items-center gap-2">
        <label className="text-2xs text-mist/55 w-24 shrink-0">Card ₹</label>
        <input value={card} onChange={(e) => setCard(e.target.value)} inputMode="decimal" placeholder="0"
          className="flex-1 bg-ink border border-rim rounded px-2 py-1 text-xs text-mist tabular-nums focus:border-gold/40 outline-none" />
      </div>
      <div className={`text-2xs ${previewError ? "text-gold" : "text-mist/45"}`}>
        {previewError ?? `Sum ${fmt(sum)} of ${fmt(total)} ✓`}
      </div>
      {err && <div className="text-2xs text-ruby">{err}</div>}
      <div className="flex items-center gap-2 pt-0.5">
        <button onClick={() => save(false)} disabled={saving || !!previewError}
          className="text-2xs px-2.5 py-1 rounded-md bg-gold/15 text-gold border border-gold/30 hover:bg-gold/25 disabled:opacity-40 transition-all">
          {saving ? "Saving…" : "Save"}
        </button>
        <button onClick={() => setOpen(false)} disabled={saving}
          className="text-2xs px-2 py-1 rounded-md text-mist/50 hover:text-mist transition-all">Cancel</button>
        {already && (
          <button onClick={() => save(true)} disabled={saving}
            className="text-2xs px-2 py-1 rounded-md text-ruby/70 hover:text-ruby ml-auto transition-all">Clear verification</button>
        )}
      </div>
    </div>
  );
}

/** The plain-English "how this was paid" line inside an expanded order. */
function PaymentDetail({ o }: { o: Order }) {
  const brand = o.voucher_brand_key ? `${voucherLabel(o.voucher_brand_key)} ` : "";
  // 1. Human-verified — strongest, said explicitly.
  if (isManuallyVerified(o)) {
    const v = o.voucher_paid_amount ?? o.voucher_amount ?? null;
    const c = o.card_paid_amount ?? (isCardLinked(o) ? o.txn.amount_inr : null);
    return (
      <span className="text-emerald/80">
        ✓ You verified: {v != null ? `${fmt(v)} ${brand}voucher` : ""}{v != null && c != null ? " + " : ""}
        {c != null ? `${fmt(c)} on card${isCardLinked(o) ? ` ••${o.txn.card_last4}` : ""}` : ""}
      </span>
    );
  }
  // 2. Evidence-backed split (receipt-stated or exact-remainder).
  if (isCardLinked(o) && isVoucherFunded(o)) {
    return (
      <span className="text-amber/80">
        Paid via {fmt(o.voucher_amount)} {brand}voucher + {fmt(o.card_paid_amount ?? o.txn.amount_inr)} on card ••{o.txn.card_last4}
        {o.payment_evidence === "inferred_split" ? " · inferred from exact payment remainder" : " · stated in receipt"}
      </span>
    );
  }
  // 3. Card only.
  if (isCardLinked(o)) {
    return <span>Paid on card ••{o.txn.card_last4} · {fmt(o.txn.amount_inr)} · {day(o.txn.txn_at)}</span>;
  }
  // 4. Voucher only — a best-effort guess reads "likely" and dimmer.
  if (isVoucherFunded(o)) {
    const likely = isLikelyVoucher(o);
    return (
      <span className={likely ? "text-amber/55" : "text-amber/80"}>
        {likely ? "Likely paid via " : "Paid via "}{fmt(o.voucher_amount)} {brand}voucher
        {o.voucher_txn ? ` → bought on card ••${o.voucher_txn.card_last4} · ${day(o.voucher_txn.txn_at)}` : ""}
        {likely ? " · best-effort match — verify to confirm" : ""}
      </span>
    );
  }
  // 5. Nothing lines up.
  return <span>Not linked to a card charge{o.review_status === "pending" ? " (pending review)" : ""}</span>;
}

export default function OrdersTab({ onReview }: { onReview?: (focus: import("./ReviewTab").ReviewFocus) => void } = {}) {
  const { data: ordersData, loading, error: fetchError } = useOrdersAll();
  const orders = useMemo(() => ((ordersData?.orders as Order[]) ?? []).flatMap(order => {
    const display = orderDisplay(order);
    return display ? [{ ...order, display }] : [];
  }), [ordersData]);
  const error =
    fetchError ??
    (ordersData?.error === "missing_orders_table" ? "migration" : ordersData?.error ?? null);

  const [search, setSearch]     = useState("");
  const [source, setSource]     = useState<string>("all");
  const [link, setLink]         = useState<LinkFilter>("all");
  const [showDups, setShowDups] = useState(false);
  const [page, setPage]         = useState(1);
  const [expanded, setExpanded] = useState<string | null>(null);

  const [backfilling, setBackfilling] = useState(false);
  const [backfillMsg, setBackfillMsg] = useState<string | null>(null);
  const [uploadSource, setUploadSource] = useState<"amazon" | "blinkit">("amazon");
  const [importing, setImporting] = useState(false);
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const uploadInput = useRef<HTMLInputElement>(null);

  useEffect(() => { setPage(1); }, [search, source, link, showDups]);

  // Full-history backfill — pulls 8 years of order emails. Long-running
  // (20–30 min); guarded so it's never a casual click. Streams NDJSON progress.
  async function loadFullHistory() {
    if (backfilling) return;
    if (!window.confirm("Load full order history?\n\nThis scans ~8 years of order emails and can take 20–30 minutes. Keep this tab open until it finishes.")) return;
    setBackfilling(true);
    setBackfillMsg("Starting — scanning 8 years of order emails…");
    try {
      const res = await fetch("/api/gmail/orders/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lookback_days: EIGHT_YEARS_DAYS }),
      });
      if (!res.ok) {
        const e = await res.json().catch(() => ({ message: `HTTP ${res.status}` }));
        throw new Error(e.message || e.error || `HTTP ${res.status}`);
      }
      if (!res.body) throw new Error("No response body");
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let done: any = null;
      while (true) {
        const { done: rdone, value } = await reader.read();
        if (rdone) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines.filter(Boolean)) {
          let msg: any;
          try { msg = JSON.parse(line); } catch { continue; }
          if (msg.status === "error") throw new Error(msg.message || "Sync failed");
          if (msg.status === "done") done = msg;
          if (msg.status === "syncing" && typeof msg.fetched === "number" && msg.total) {
            setBackfillMsg(`Fetching order emails: ${msg.fetched}/${msg.total} · ${msg.new_orders ?? 0} parsed`);
          } else if (msg.message) {
            setBackfillMsg(msg.message);
          }
        }
      }
      const n = done?.new_orders ?? 0;
      const m = done?.matched ?? 0;
      setBackfillMsg(`✓ Done — ${n} new order${n === 1 ? "" : "s"} added${m ? `, ${m} linked to a card` : ""}.`);
      await refreshOrdersAll();
    } catch (e) {
      setBackfillMsg(`Error: ${(e as Error).message}`);
    } finally {
      setBackfilling(false);
    }
  }

  async function importOrders(file: File) {
    if (importing) return;
    setImporting(true);
    setImportMsg(null);
    try {
      const form = new FormData();
      form.set("source", uploadSource);
      form.set("file", file);
      const res = await fetch("/api/orders/import", { method: "POST", body: form });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.message || "Import failed");
      const removed = Number(json?.removedDeliveredEmails ?? 0);
      setImportMsg(`Imported ${json.imported} ${uploadSource === "amazon" ? "Amazon" : "Blinkit"} order${json.imported === 1 ? "" : "s"}${removed ? ` and cleared ${removed} old Amazon delivery email${removed === 1 ? "" : "s"}` : ""}. ${json.associationWarning ?? "Card and voucher matching complete."}`);
      await Promise.all([refreshOrdersAll(), refreshTransactionsAll()]);
    } catch (e) {
      setImportMsg((e as Error).message || "Couldn't import that file. Try again.");
    } finally {
      setImporting(false);
      if (uploadInput.current) uploadInput.current.value = "";
    }
  }

  const sources = useMemo(() => {
    const s = new Set(orders.map((o) => o.source));
    return ["all", ...Array.from(s).sort()];
  }, [orders]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      // Duplicates (same purchase via another entity) are hidden unless asked for.
      if (!showDups && isDuplicate(o)) return false;
      if (source !== "all" && o.source !== source) return false;
      if (link === "linked"   && !isCardLinked(o)) return false;
      if (link === "unlinked" &&  isCardLinked(o)) return false;
      if (!q) return true;
      const hay = [o.display.name, o.display.sourceLabel, o.merchant_name, o.order_ref, o.raw_subject, ...o.display.items.map(i => i.name)]
        .filter(Boolean).join(" ").toLowerCase();
      return hay.includes(q);
    });
  }, [orders, search, source, link, showDups]);

  const stats = useMemo(() => {
    let value = 0, linked = 0, withItems = 0, total = 0, dups = 0;
    for (const o of orders) {
      // Duplicates (same purchase, another entity) never count toward anything.
      if (isDuplicate(o)) { dups++; continue; }
      total++;
      // Voucher-funded orders are NOT re-tallied — the funding GYFTR card charge
      // already counts that spend (avoids double-counting voucher + order).
      if (o.total_amount != null && o.kind === "order" && !isVoucherFunded(o)) value += Number(o.total_amount);
      if (isCardLinked(o) || isVoucherFunded(o)) linked++;
      if (o.display.items.length > 0) withItems++;
    }
    return { total, value, linked, withItems, dups };
  }, [orders]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE));
  const pageRows = filtered.slice((page - 1) * PAGE, page * PAGE);

  if (error === "migration") {
    return (
      <div className="max-w-3xl mx-auto px-4 lg:px-8 py-10">
        <Alert id="setup:Orders" what="setup needed for Orders" quiet="Orders isn’t set up yet." className="rounded-2xl border border-amber/40 bg-amber/5 p-5 text-sm leading-relaxed">
          <div className="font-semibold text-amber mb-1.5">One-time setup needed for Orders</div>
          <p className="text-mist/75">
            Open Supabase → <span className="text-mist font-medium">SQL Editor</span>, run{" "}
            <code className="text-amber/90 bg-ink px-1.5 py-0.5 rounded text-xs">supabase/migrations/011_orders.sql</code>{" "}
            (and 013, 014), then run an order sync.
          </p>
        </Alert>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto px-4 lg:px-8 py-6 space-y-5">
      <header className="flex items-start justify-between gap-4 flex-wrap">
        <h1 className="font-serif text-2xl text-gold tracking-tight">Orders</h1>
        <details className="record-tools text-sm text-mist/80"><summary className="min-h-7 py-1.5">Import &amp; data tools</summary>
        {stats.dups > 0 && (
          <button onClick={() => setShowDups((v) => !v)}
            title="Same-purchase duplicates (a merchant + its payment gateway report the one charge)"
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-all border ${
              showDups ? "bg-surface text-mist border-rim" : "text-mist/45 hover:text-mist/70 border-transparent"
            }`}>
            {showDups ? "Hiding none" : `Hidden: ${stats.dups} duplicate${stats.dups === 1 ? "" : "s"}`}
          </button>
        )}
          <div className="flex items-center justify-end gap-2 mt-3">
            <select value={uploadSource} onChange={(e) => setUploadSource(e.target.value as "amazon" | "blinkit")} disabled={importing}
              className="bg-ink border border-rim rounded-lg px-2 py-1.5 text-xs text-mist/75 focus:border-gold/40 outline-none disabled:opacity-40">
              <option value="amazon">Amazon CSV</option>
              <option value="blinkit">Blinkit JSON</option>
            </select>
            <input ref={uploadInput} type="file" className="hidden"
              accept={uploadSource === "amazon" ? ".csv,text/csv" : ".json,application/json"}
              onChange={(e) => { const file = e.target.files?.[0]; if (file) void importOrders(file); }} />
            <button onClick={() => uploadInput.current?.click()} disabled={importing}
              className="px-3 py-1.5 rounded-lg text-xs font-medium border border-gold/30 text-gold hover:bg-gold/10 disabled:opacity-40 transition-all">
              {importing ? "Importing…" : "Import export"}
            </button>
          </div>
          {importMsg && <div className="text-2xs text-mist/55 max-w-xs">{importMsg}</div>}
          <button
            onClick={loadFullHistory}
            disabled={backfilling}
            className="px-3 py-1.5 rounded-lg text-xs font-medium border border-rim text-mist/75 hover:text-mist hover:border-gold/30 disabled:opacity-40 transition-all">
            {backfilling ? "Loading…" : "Load full history (8y)"}
          </button>
          {backfillMsg && <div className="text-2xs text-mist/55 max-w-xs">{backfillMsg}</div>}
        </details>
      </header>

      <OrderCoverage coverage={ordersData?.coverage ?? []} />

      {/* Summary tiles */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: "All orders", value: stats.total.toLocaleString("en-IN") },
          { label: "Total value", value: fmt(stats.value) },
          { label: "Card or voucher", value: stats.linked.toLocaleString("en-IN") },
          { label: "With item detail", value: stats.withItems.toLocaleString("en-IN") },
        ].map((s) => (
          <div key={s.label} className="stat-tile">
            <div className="text-xs uppercase tracking-widest text-mist/80">{s.label}</div>
            <div className="text-xl font-semibold text-mist mt-1 tabular-nums">{s.value}</div>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="record-filters flex items-center gap-2 flex-wrap">
        <input
          aria-label="Search orders"
          value={search} onChange={(e) => setSearch(e.target.value)}
          placeholder="Search item, merchant, order #…"
          className="flex-1 min-w-[180px] bg-ink border border-rim rounded-lg px-3 py-1.5 text-sm text-mist placeholder:text-mist/30 focus:border-gold/40 outline-none" />
        <select aria-label="Order source" value={source} onChange={(e) => setSource(e.target.value)}
          className="record-select">
          {sources.map((s) => <option key={s} value={s}>{s === "all" ? "All sources" : orderSourceLabel(s)}</option>)}
        </select>
        <select aria-label="Order payment link" value={link} onChange={e => setLink(e.target.value as LinkFilter)} className="record-select">
          <option value="all">All payments</option><option value="linked">Card-linked</option><option value="unlinked">Unlinked</option>
        </select>

      </div>

      {/* Ledger */}
      {showDups && <p className="text-xs text-gold">Including {stats.dups} duplicates · <button type="button" onClick={() => setShowDups(false)} className="underline">Hide duplicates</button></p>}

      {loading ? (
        <div className="flex items-center justify-center py-20 text-mist/55 text-sm">Loading…</div>
      ) : error ? (
        <Alert id="orders-load" what="orders couldn’t load" quiet="Your orders aren’t loaded." className="rounded-2xl border border-ruby/30 bg-ruby/5 p-4 text-sm text-ruby">{error}</Alert>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-rim bg-surface p-10 text-center text-sm text-mist/70">
          {orders.length === 0
            ? "No purchases yet. Open Import & data tools to add an export or load email history."
            : "No orders match these filters."}
        </div>
      ) : (
        <>
          <div className="rounded-2xl border border-rim bg-surface shadow-card divide-y divide-wire overflow-hidden">
            {pageRows.map((o) => {
              const open = expanded === o.id;
              const { name, items, sourceLabel, dining, billBeforeDiscounts } = o.display;
              return (
                <div key={o.id}>
                  <button
                    onClick={() => setExpanded(open ? null : o.id)}
                    className="order-row w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-raised/40 transition-colors" aria-expanded={open}>
                    <span className="order-source text-2xs uppercase tracking-widest text-gold w-16 shrink-0">
                      {sourceLabel}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm text-mist line-clamp-2 break-words" title={name || undefined}>
                        {name || (o.kind === "refund" ? "Refund" : "Purchase")}
                        {name && o.kind === "refund" && <span className="text-ruby/80 text-xs"> · refund</span>}
                      </div>
                      <div className="text-2xs text-mist/80">
                        {day(o.order_at)}{items.length > 0 ? ` · ${items.length} item${items.length > 1 ? "s" : ""}` : ""}
                      </div>
                    </div>
                    <LinkBadge o={o} />
                    <span className="order-amount text-sm font-semibold text-mist tabular-nums sm:w-24 text-right shrink-0">{fmt(o.total_amount)}</span>
                    <svg className={`w-3.5 h-3.5 text-mist/40 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} fill="none" viewBox="0 0 16 16" stroke="currentColor" strokeWidth={1.6}>
                      <path d="M4 6l4 4 4-4" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                  {open && (
                    <div className="px-4 pb-4 pt-1 bg-raised/30 space-y-3">
                      {items.length > 0 ? (
                        <ul className="space-y-1">
                          {items.map((it, i) => (
                            <li key={i} className="text-xs text-mist/75 flex justify-between gap-3">
                              <span>{it.qty && it.qty > 1 ? `${it.qty}× ` : ""}{it.name}</span>
                              {it.price != null && <span className="tabular-nums text-mist/50 shrink-0">{fmt(it.price)}</span>}
                            </li>
                          ))}
                        </ul>
                      ) : !dining && (
                        <div className="text-xs text-mist/40 italic">No line-item detail in this email.</div>
                      )}
                      {billBeforeDiscounts != null && <div className="text-xs text-mist/80">Bill before discounts {fmt(billBeforeDiscounts)}</div>}
                      <div className="pt-1 border-t border-wire space-y-2">
                        <div className="flex flex-wrap gap-x-6 gap-y-1 text-2xs text-mist/50">
                          {o.order_ref && <span>Order #{o.order_ref}</span>}
                          <PaymentDetail o={o} />
                          {onReview && o.txn && !isDuplicate(o) && (o.review_status === "pending" || o.review_status === "confirmed") &&
                            <button type="button" className="min-h-10 text-xs text-gold underline" onClick={() =>
                              onReview({ id: o.id, kind: o.kind, status: o.review_status === "pending" ? "pending" : "confirmed" })}>
                              Review link
                            </button>}
                        </div>
                        {o.kind === "order" && !isDuplicate(o) && <VerifyPayment order={o} onSaved={() => { void Promise.allSettled([refreshOrdersAll(), refreshTransactionsAll()]); }} />}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Pagination */}
          <div className="flex items-center justify-between text-xs text-mist/80">
            <span>{filtered.length.toLocaleString("en-IN")} order{filtered.length === 1 ? "" : "s"}</span>
            <div className="flex items-center gap-1.5">
              <button aria-label="Previous orders page" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}
                className="min-h-9 min-w-9 rounded border border-rim hover:border-gold/30 disabled:opacity-20 transition-all">‹</button>
              <span className="tabular-nums">{page} / {pageCount}</span>
              <button aria-label="Next orders page" disabled={page >= pageCount} onClick={() => setPage((p) => p + 1)}
                className="min-h-9 min-w-9 rounded border border-rim hover:border-gold/30 disabled:opacity-20 transition-all">›</button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
