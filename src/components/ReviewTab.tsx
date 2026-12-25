"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { refreshOrdersAll } from "@/lib/orders-cache";
import { refreshTransactionsAll } from "@/lib/transactions-cache";
import { reviewGap, reviewMerchant, reviewReason } from "@/lib/review-presentation";
import type { OrderSource } from "@/lib/parsers/orders/types";
import OrderCoverage, { type ImportCoverage } from "./OrderCoverage";

type Item = { name: string; qty?: number | null; price?: number | null };
type Txn = { id: string; card_last4: string; amount_inr: number | string; txn_at: string; merchant: string | null; category: string | null };
type ReviewOrder = {
  id: string; source: OrderSource; kind: "order" | "refund"; order_ref: string | null;
  merchant_name: string | null; total_amount: number | string | null; order_at: string; items: Item[];
  card_paid_amount?: number | string | null; voucher_paid_amount?: number | string | null;
  payment_evidence?: string | null; raw_subject?: string | null;
  match_confidence: "high" | "medium" | "low" | null;
  review_status: "unmatched" | "pending" | "confirmed" | "rejected"; txn: Txn | null;
};
type Status = "pending" | "confirmed" | "rejected";
type Kind = ReviewOrder["kind"];
export type ReviewFocus = { id: string; kind: Kind; status: "pending" | "confirmed" };
const LABELS: Record<string, string> = { swiggy: "Swiggy", zomato: "Zomato", bigbasket: "BigBasket", amazon: "Amazon", blinkit: "Blinkit", shopify: "Shopify", generic: "Online", razorpay: "Razorpay", apple: "Apple", smartbuy: "SmartBuy", ikea: "IKEA" };
const fmt = (v: number | string | null | undefined) => v == null ? "—" : new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(v));
const day = (v: string) => new Date(v).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const time = (v: string) => new Date(v).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
const TABS: { key: Status; label: string }[] = [{ key: "pending", label: "Needs review" }, { key: "confirmed", label: "Confirmed" }, { key: "rejected", label: "Rejected" }];

export default function ReviewTab({ onChanged, focus }: { onChanged?: () => void; focus?: ReviewFocus }) {
  const [status, setStatus] = useState<Status>(focus?.status ?? "pending");
  const [kind, setKind] = useState<Kind>(focus?.kind ?? "order");
  const [orders, setOrders] = useState<ReviewOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorDismissed, setErrorDismissed] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [source, setSource] = useState("all");
  const [sort, setSort] = useState("newest");
  const [coverage, setCoverage] = useState<ImportCoverage[]>([]);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [hiddenInvalid, setHiddenInvalid] = useState(0);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [focusedId, setFocusedId] = useState(focus?.id ?? null);
  const request = useRef(0);
  const actionLock = useRef(false);

  const load = useCallback(async (s: Status, signal?: AbortSignal) => {
    const version = ++request.current;
    setLoading(true); setError(null); setErrorDismissed(false);
    try {
      const res = await fetch(`/api/orders/review?status=${s}`, { signal });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error === "missing_review_status_column" ? "The review queue needs its database setup. Run migration 014, then retry." : "Couldn't load matches. Please retry.");
      if (version !== request.current || signal?.aborted) return;
      setOrders(json.orders ?? []); setCoverage(json.coverage ?? []); setHiddenInvalid(json.hiddenInvalid ?? 0);
    } catch (e) {
      if (version === request.current && !signal?.aborted) setError(e instanceof Error ? e.message : "Couldn't reach the server. Please retry.");
    } finally {
      if (version === request.current && !signal?.aborted) setLoading(false);
    }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void load(status, controller.signal);
    return () => { controller.abort(); };
  }, [status, load]);

  async function act(order: ReviewOrder, action: "approve" | "reject") {
    if (actionLock.current) return;
    actionLock.current = true; setBusyId(order.id); setActionError(null); setNotice(null);
    try {
      const res = await fetch("/api/orders/review", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: order.id, action }) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(res.status === 409 || res.status === 404 ? "This match changed elsewhere. Refresh the queue before deciding." : "Couldn't save your decision. The match is still here; please retry.");
      setOrders(os => os.filter(o => o.id !== order.id));
      setNotice(action === "approve" ? "Match approved." : "Match rejected. The order stays in Orders and won't be proposed again.");
      onChanged?.();
      await Promise.allSettled([refreshOrdersAll(), refreshTransactionsAll()]);
      if (!json.ok) setNotice("Decision saved. Refresh to see the latest queue.");
    } catch (e) { setActionError(e instanceof Error ? e.message : "Couldn't save. Please retry."); }
    finally { setBusyId(null); actionLock.current = false; }
  }
  const kindOrders = useMemo(() => orders.filter(o => o.kind === kind), [orders, kind]);
  const sources = useMemo(() => [...new Set(kindOrders.map(o => o.source))].sort(), [kindOrders]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase().replace(/[,₹]/g, "");
    return kindOrders.filter(o => (!focusedId || o.id === focusedId) && (source === "all" || o.source === source) && (!q ||
      `${o.merchant_name ?? ""} ${o.source} ${o.order_ref ?? ""} ${o.total_amount ?? ""} ${o.txn?.card_last4 ?? ""} ${o.txn?.merchant ?? ""} ${o.items.map(i => i.name).join(" ")}`.toLowerCase().replace(/[,₹]/g, "").includes(q)))
      .sort((a, b) => sort === "amount" ? Number(b.total_amount ?? 0) - Number(a.total_amount ?? 0) : (sort === "oldest" ? 1 : -1) * (Date.parse(a.order_at) - Date.parse(b.order_at)));
  }, [kindOrders, focusedId, search, source, sort]);
  const pages = Math.max(1, Math.ceil(shown.length / 10));
  const visiblePage = Math.min(page, pages);
  useEffect(() => { setPage(1); }, [search, status, kind, source, sort]);
  function switchStatus(s: Status) { if (busyId) return; setStatus(s); setSearch(""); setSource("all"); setFocusedId(null); setNotice(null); setActionError(null); }

  return <div className="max-w-5xl mx-auto px-4 lg:px-8 py-6 space-y-4">
    <header className="flex justify-between items-start gap-3">
      <div><h1 className="font-serif text-3xl text-gold tracking-tight">Review matches</h1>
        <p className="text-sm text-mist/60 mt-1">Only the uncertain links need your eye. Clear matches take care of themselves.</p></div>
      <button className="shrink-0 min-h-10 px-3 text-xs border border-rim rounded-xl text-mist/70 hover:border-gold/40 disabled:opacity-40" disabled={loading || !!busyId} onClick={() => void load(status)}>Refresh</button>
    </header>
    <OrderCoverage coverage={coverage} />
    <div className="flex gap-1 rounded-xl bg-raised/60 p-1 border border-rim" role="group" aria-label="Review status">
      {TABS.map(t => <button key={t.key} disabled={!!busyId} aria-pressed={status === t.key} onClick={() => switchStatus(t.key)} className={`flex-1 sm:flex-none min-h-10 px-2 sm:px-3 rounded-lg text-2xs sm:text-xs whitespace-nowrap font-medium transition-colors disabled:opacity-50 ${status === t.key ? "bg-surface shadow-sm text-gold" : "text-mist/55 hover:text-mist"}`}>{t.label}{status === t.key && !loading ? ` · ${orders.length}` : ""}</button>)}
    </div>
    <div className="view-switch" role="group" aria-label="Type of match">
      {([["order", "Purchases"], ["refund", "Refunds"]] as const).map(([value, label]) =>
        <button key={value} type="button" disabled={!!busyId} aria-pressed={kind === value}
          onClick={() => { setKind(value); setSource("all"); setSearch(""); setFocusedId(null); setActionError(null); }}>
          {label}{!loading && !error ? ` · ${orders.filter(order => order.kind === value).length}` : ""}
        </button>)}
    </div>
    <div aria-live="polite">{notice && <p className="text-xs text-emerald">{notice}</p>}</div>
    {actionError && <div role="alert" className="rounded-xl border border-ruby/30 bg-ruby/5 p-3 text-sm text-ruby">{actionError}
      <button type="button" className="underline min-h-10 px-2" onClick={() => setActionError(null)}>Dismiss</button>
    </div>}
    {hiddenInvalid > 0 && !loading && <p className="text-xs text-amber">{hiddenInvalid} stale or conflicting link{hiddenInvalid === 1 ? " is" : "s are"} excluded from decisions. The orders remain in Orders.</p>}
    {error ? (errorDismissed ? null : <div role="alert" className="rounded-xl border border-ruby/30 p-4 text-sm text-ruby">{error}
      <button type="button" className="underline min-h-10 px-2" onClick={() => void load(status)}>Retry</button>
      <button type="button" className="underline min-h-10 px-2" onClick={() => setErrorDismissed(true)}>Dismiss</button>
    </div>)
      : loading ? <div className="py-16 text-center text-sm text-mist/55" role="status">Loading matches…</div>
      : kindOrders.length === 0 ? <p className="rounded-2xl border border-rim bg-surface p-8 text-center text-sm text-mist/70">
        {status === "pending" ? `No ${kind === "order" ? "purchase" : "refund"} matches need a decision.` : status === "confirmed" ? "No confirmed matches yet." : "No rejected matches."}
      </p>
      : <>
        <div className="flex flex-wrap gap-2">
          <input aria-label="Search review matches" value={search} onChange={e => setSearch(e.target.value)} placeholder="Merchant, amount, card or item…" className="flex-1 min-w-0 min-h-11 bg-surface border border-rim rounded-xl px-3 text-base sm:text-sm text-mist placeholder:text-mist/40 outline-none focus:border-gold/50" />
          <button aria-expanded={filtersOpen} aria-controls="review-filters" onClick={() => setFiltersOpen(v => !v)} className="sm:hidden min-h-11 px-3 rounded-xl border border-rim bg-surface text-xs text-mist/70">Filter &amp; sort{source !== "all" || sort !== "newest" ? " · on" : ""}</button>
          <div id="review-filters" className={`w-full sm:w-auto grid-cols-2 gap-2 ${filtersOpen ? "grid" : "hidden"} sm:flex`}>
          <select aria-label="Review source" value={source} onChange={e => setSource(e.target.value)} className="min-w-0 min-h-11 bg-surface border border-rim rounded-xl px-2 text-xs text-mist/75"><option value="all">All sources</option>{sources.map(s => <option key={s} value={s}>{LABELS[s] ?? s}</option>)}</select>
          <select aria-label="Sort review matches" value={sort} onChange={e => setSort(e.target.value)} className="min-w-0 min-h-11 bg-surface border border-rim rounded-xl px-2 text-xs text-mist/75"><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="amount">Largest amounts</option></select>
          </div>
        </div>
        {(focusedId || shown.length !== kindOrders.length) && <p className="text-xs text-mist/55">{shown.length} of {kindOrders.length} matches <button className="underline ml-2 min-h-9" onClick={() => { setSearch(""); setSource("all"); setFocusedId(null); }}>{focusedId ? "Show all matches" : "Clear filters"}</button></p>}
        {shown.length === 0 && <p className="py-8 text-center text-sm text-mist/60">No matches. Try another merchant, amount or source.</p>}
        <div className="space-y-3">{shown.slice((visiblePage - 1) * 10, visiblePage * 10).map(o => {
          const label = LABELS[o.source] ?? o.source;
          const merchant = reviewMerchant(o.merchant_name, label);
          const cardPortion = o.kind === "refund" ? o.total_amount : o.card_paid_amount ?? o.total_amount;
          const split = o.kind === "order" && Number(o.voucher_paid_amount) > 0;
          const reason = o.txn ? reviewReason({ ...o, total_amount: o.total_amount == null ? null : Number(o.total_amount), card_paid_amount: o.card_paid_amount == null ? null : Number(o.card_paid_amount) }, { ...o.txn, amount_inr: Number(o.txn.amount_inr), txn_type: o.kind === "refund" ? "credit" : "debit" }) : "Rejected link · automatic matching stays off for this order";
          return <article key={o.id} aria-label={`${merchant} ${fmt(o.total_amount)}`} className="rounded-2xl border border-rim bg-surface shadow-card overflow-hidden">
            <div className="px-4 pt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-mist/55"><span className="font-medium text-emerald">{label}{o.kind === "refund" ? " · Refund" : ""}</span><span>· {day(o.order_at)}</span>{o.txn && <span className="ml-auto">{reviewGap(o.order_at, o.txn.txn_at)}</span>}</div>
            <div className="px-4 py-3 grid grid-cols-[minmax(0,1fr)_auto] gap-3 items-start">
              <div className="min-w-0"><h2 className="text-sm font-semibold text-mist line-clamp-2 break-words">{merchant}</h2><p className="mt-1 text-xs text-mist/60 break-words">{o.txn ? <>{o.kind === "refund" ? "Credit" : "Charge"}: {o.txn.merchant || "Unknown merchant"} <span className="whitespace-nowrap">· ••{o.txn.card_last4}</span></> : "No card charge linked"}</p></div>
              <div className="text-right tabular-nums"><p className="text-lg font-semibold text-mist">{fmt(cardPortion)}</p><p className="text-2xs text-mist/50">{split ? `Card portion · ${fmt(o.total_amount)} total` : o.kind === "refund" ? "Refund amount" : o.txn ? "Order & charge" : "Order amount"}</p></div>
            </div>
            {split && <p className="px-4 pb-2 text-xs text-amber">{fmt(o.voucher_paid_amount)} voucher portion · {o.payment_evidence === "manual" ? "entered by you" : o.payment_evidence === "inferred_split" ? "likely split" : "from receipt"}</p>}
            <div className="px-4 pb-3 flex flex-wrap gap-x-3 gap-y-1 items-center"><p className="text-2xs text-mist/60">{reason}</p>{o.txn && <span className="text-2xs text-emerald">{Math.abs(Number(cardPortion) - Number(o.txn.amount_inr)) < 0.005 ? "Amount agrees" : `Charge ${fmt(o.txn.amount_inr)} · within ₹0.75`}</span>}</div>
            <div className="border-t border-wire px-4 py-2 grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 bg-raised/20"><details className="col-start-1 col-span-2 row-start-1 text-xs text-mist/65"><summary className={`cursor-pointer min-h-11 flex items-center ${status !== "rejected" ? "pr-40" : ""}`}>Details{o.items.length ? ` · ${o.items.length} item${o.items.length === 1 ? "" : "s"}` : ""}</summary>
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 pb-3"><dt>Order</dt><dd className="break-words">{o.merchant_name || label} · {time(o.order_at)}</dd><dt>Reference</dt><dd className="break-all">{o.order_ref || "Not provided"}</dd>{o.txn && <><dt>Card {o.kind === "refund" ? "credit" : "charge"}</dt><dd className="break-words">{fmt(o.txn.amount_inr)} · {o.txn.merchant} · ••{o.txn.card_last4} · {time(o.txn.txn_at)}</dd></>}{o.raw_subject && <><dt>Email</dt><dd className="break-words">{o.raw_subject}</dd></>}</dl>
              {o.items.length > 0 && <ul className="border-t border-wire py-3 space-y-2">{o.items.map((it, i) => <li key={i} className="flex justify-between gap-4"><span className="min-w-0 break-words">{it.qty && it.qty > 1 ? `${it.qty}× ` : ""}{it.name}</span>{it.price != null && <span className="shrink-0 tabular-nums">{fmt(it.price)}</span>}</li>)}</ul>}
            </details>
            {status !== "rejected" && <div className="col-start-2 row-start-1 self-start flex gap-1 z-10"><button disabled={!!busyId} onClick={() => void act(o, "reject")} className="min-h-11 px-3 rounded-xl text-xs text-ruby hover:bg-ruby/5 disabled:opacity-40">Reject</button>{status === "pending" && <button disabled={!!busyId || !o.txn} onClick={() => void act(o, "approve")} className="min-h-11 px-4 rounded-xl text-xs font-semibold bg-emerald/10 border border-emerald/25 text-emerald hover:bg-emerald/20 disabled:opacity-40">{busyId === o.id ? "Saving…" : "Approve"}</button>}</div>}</div>
          </article>;
        })}</div>
        {pages > 1 && <nav className="list-pagination" aria-label="Review pages"><span>{(visiblePage - 1) * 10 + 1}–{Math.min(visiblePage * 10, shown.length)} of {shown.length}</span><button aria-label="Previous review page" disabled={visiblePage <= 1} onClick={() => { setPage(visiblePage - 1); window.scrollTo({ top: 0, behavior: "instant" }); }}>←</button><span>{visiblePage}/{pages}</span><button aria-label="Next review page" disabled={visiblePage >= pages} onClick={() => { setPage(visiblePage + 1); window.scrollTo({ top: 0, behavior: "instant" }); }}>→</button></nav>}
      </>}
    <details className="text-xs text-mist/55 border-t border-wire pt-3"><summary className="cursor-pointer min-h-10">What gets matched automatically?</summary><p className="pb-3 leading-relaxed">A unique card transaction can be confirmed when the amount, merchant and timing agree. Very similar merchant names can qualify within two hours. Unrecognised names and competing charges need your decision. Refunds are reviewed separately from purchases.</p></details>
  </div>;
}
