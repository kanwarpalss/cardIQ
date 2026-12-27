"use client";

import { useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import { fmtDate } from "@/lib/format";
import { VOUCHER_TYPE_LABELS } from "@/lib/redemptions";
import { istDay } from "@/lib/rewards/dates";
import { refreshVouchersAfterChange, refreshVouchersAll, useVouchersAll, voucherChangeEvent } from "@/lib/vouchers-cache";
import VoucherRoom from "./VoucherRoom";
import { voucherWalletItems, walletItemIsUsed, walletItemNeedsReview, type SavedVoucher, type WalletItem } from "@/lib/voucher-wallet";

const PAGE = 12;
const walletViewKey = "cardiq:voucher-wallet:view";
const control = "min-h-11 w-full min-w-0 rounded-lg border border-rim bg-ink px-3 py-2 text-sm text-mist";
const button = "min-h-11 rounded-lg border border-rim px-3 py-2 text-sm font-medium text-teal hover:bg-raised disabled:opacity-50";
const primary = "min-h-11 rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";
const inr = (value: number) => "₹" + value.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const views = ["Current", "Starred", "Review", "History", "All"] as const;
type View = typeof views[number];
const sortModes = ["Expiry first", "Recently added", "Brand A–Z", "Highest value"] as const;
type Order = typeof sortModes[number];
const recordedLabels = {
  used: "Fully drawn in the ledger",
  "likely-used": "Likely used",
  "some-use": "Some use recorded",
  "likely-some-use": "Likely partly used",
  unknown: "Usage unknown",
};
const date = (value: string) => {
  if (!value.includes("T")) return fmtDate(value);
  const timestamp = new Date(value);
  return Number.isNaN(timestamp.getTime()) ? "Date unknown" : fmtDate(istDay(timestamp));
};

function newVoucherId(): string {
  // The Mac mini app can be served over HTTP, where randomUUID is unavailable.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function WalletSelect({ children, ...props }: Omit<ComponentProps<"select">, "className">) {
  return <span className="relative block min-w-0">
    <select {...props} className={`${control} appearance-none pr-9`}>{children}</select>
    <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-3 flex items-center">⌄</span>
  </span>;
}

type VoucherForm = {
  brand: string; title: string; voucher_type: SavedVoucher["voucher_type"];
  quantity: string; value_inr: string; expires_on: string; granted_by: string; code: string; notes: string;
};
const blank: VoucherForm = {
  brand: "", title: "", voucher_type: "gift_card", quantity: "1", value_inr: "",
  expires_on: "", granted_by: "", code: "", notes: "",
};

function fromSaved(row: SavedVoucher): VoucherForm {
  return {
    brand: row.brand, title: row.title ?? "", voucher_type: row.voucher_type,
    quantity: String(row.quantity), value_inr: row.value_inr == null ? "" : String(row.value_inr),
    expires_on: row.expires_on ?? "", granted_by: row.granted_by ?? "", code: row.code ?? "", notes: row.notes ?? "",
  };
}

function VoucherEditor({ initial, existing, busy, onClose, onSave }: {
  initial: VoucherForm; existing: boolean; busy: boolean; onClose: () => void; onSave: (value: VoucherForm) => void;
}) {
  const [draft, setDraft] = useState(initial);
  function update<K extends keyof VoucherForm>(field: K, value: VoucherForm[K]) {
    setDraft(previous => ({ ...previous, [field]: value }));
  }
  return (
    <form onSubmit={event => { event.preventDefault(); onSave(draft); }} className="rounded-2xl border border-rim bg-surface p-4 shadow-card space-y-4">
      <h2 className="text-lg font-semibold">{existing ? "Edit saved voucher" : "Add a voucher"}</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-sm">Brand<input required maxLength={120} value={draft.brand} onChange={e => update("brand", e.target.value)} className={control} /></label>
        <label className="space-y-1 text-sm">Name or description<input maxLength={180} value={draft.title} onChange={e => update("title", e.target.value)} className={control} /></label>
        <label className="space-y-1 text-sm">Voucher type<WalletSelect value={draft.voucher_type} onChange={e => update("voucher_type", e.target.value as VoucherForm["voucher_type"])}>
          {Object.entries(VOUCHER_TYPE_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </WalletSelect></label>
        <label className="space-y-1 text-sm">Quantity<input type="number" inputMode="numeric" min={1} max={2147483647} step={1} required value={draft.quantity} onChange={e => update("quantity", e.target.value)} className={control} /></label>
        <label className="space-y-1 text-sm">Face value in ₹ (optional)<input inputMode="decimal" value={draft.value_inr} onChange={e => update("value_inr", e.target.value)} className={control} /></label>
        <label className="space-y-1 text-sm">Expiry (optional)<input type="date" value={draft.expires_on} onChange={e => update("expires_on", e.target.value)} className={control} /></label>
        <label className="space-y-1 text-sm">Issuer or source<input maxLength={160} value={draft.granted_by} onChange={e => update("granted_by", e.target.value)} className={control} /></label>
        <label className="space-y-1 text-sm">Voucher code (optional)<input autoComplete="off" maxLength={200} value={draft.code} onChange={e => update("code", e.target.value)} className={control} /></label>
        <label className="space-y-1 text-sm sm:col-span-2">Notes<textarea maxLength={500} value={draft.notes} onChange={e => update("notes", e.target.value)} className={control} /></label>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primary} disabled={busy}>{busy ? "Saving…" : "Save voucher"}</button>
        <button type="button" disabled={busy} className={button} onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

function stateLabel(item: WalletItem) {
  if (item.marked === "used") return "Used · marked by you";
  if (item.marked === "unused") return "Unused · marked by you";
  return recordedLabels[item.recorded];
}

function WalletDetails({ item, enabled, busy, onPatch, onEdit, onRemove }: {
  item: WalletItem; enabled: boolean; busy: boolean;
  onPatch: (action: "usage" | "notes", value: string | null) => void; onEdit: () => void; onRemove: () => void;
}) {
  const [notes, setNotes] = useState(item.notes ?? "");
  const [editNotes, setEditNotes] = useState(false);
  const source = item.source;
  return (
    <div className="space-y-3 border-t border-wire bg-raised/40 px-4 py-3 text-sm">
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-mist/80">
        {source.kind === "purchased" ? <>
          <span>Bought {date(source.row.purchased_at)}</span>
          {source.row.code && <span>Code ends in {source.row.code.slice(-4)}</span>}
          {source.row.funding_source === "amazon_pay" ? <span>Funded via Amazon Pay</span> :
            source.row.funding_txn && <span>Funding charge {inr(source.row.funding_txn.amount_inr)} · card ••{source.row.funding_txn.card_last4}</span>}
          {source.row.source_url && <a className="text-teal underline" href={source.row.source_url} target="_blank" rel="noreferrer">Original voucher email</a>}
        </> : <>
          <span>{VOUCHER_TYPE_LABELS[source.row.voucher_type]} · {source.row.quantity} saved</span>
          {source.row.granted_by && <span>{source.row.granted_by}</span>}
          {source.row.code && <span>Code ends in {source.row.code.slice(-4)}</span>}
        </>}
      </div>
      {source.kind === "purchased" && (source.row.spends.length > 0 ? (
        <div className="space-y-1">
          <h3 className="font-medium">Recorded voucher activity</h3>
          <ul className="space-y-1">
            {source.row.spends.map((spend, index) => <li key={index} className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 break-words">{spend.merchant} · {date(spend.orderAt)} · {spend.evidence === "manual" ? "Manually matched" :
                spend.evidence === "email" ? "Receipt evidence" : spend.evidence === "inferred_split" ? "Inferred split" :
                  spend.evidence === "inferred_fifo" ? "Likely match" : "Evidence unknown"}</span>
              <span className="shrink-0 tabular-nums">{spend.amount < 0 ? "+" : "−"}{inr(Math.abs(spend.amount))}</span>
            </li>)}
          </ul>
        </div>
      ) : <p>No recorded use yet. Check the issuer for the actual balance.</p>)}
      {item.notes && !editNotes && <p className="break-words whitespace-pre-wrap">{item.notes}</p>}
      {editNotes && <form className="flex flex-wrap gap-2" onSubmit={e => { e.preventDefault(); onPatch("notes", notes); }}>
        <label className="w-full space-y-1">Notes<textarea value={notes} maxLength={500} onChange={e => setNotes(e.target.value)} className={control} /></label>
        <button type="submit" className={primary} disabled={busy}>Save note</button>
        <button type="button" className={button} disabled={busy} onClick={() => setEditNotes(false)}>Cancel</button>
      </form>}
      <div className="flex flex-wrap gap-2">
        {item.marked !== "used" && <button type="button" className={button} disabled={!enabled || busy} onClick={() => onPatch("usage", "used")}>Mark used</button>}
        {item.marked !== "unused" && <button type="button" className={button} disabled={!enabled || busy} onClick={() => onPatch("usage", "unused")}>Mark unused</button>}
        {source.kind === "purchased" ? <>
          {item.marked && <button type="button" className={button} disabled={!enabled || busy} onClick={() => onPatch("usage", null)}>Use recorded evidence</button>}
          {!editNotes && <button type="button" className={button} disabled={!enabled || busy} onClick={() => setEditNotes(true)}>{item.notes ? "Edit note" : "Add note"}</button>}
        </> : <>
          <button type="button" className={button} disabled={busy} onClick={onEdit}>Edit voucher</button>
          <button type="button" className={button} disabled={busy} onClick={onRemove}>Remove voucher</button>
        </>}
      </div>
    </div>
  );
}

export type VoucherView = "wallet" | "limits";

export default function VouchersTab({ view, openCurrent, onViewChange, onChanged }: {
  view: VoucherView; openCurrent: boolean; onViewChange: (view: VoucherView) => void; onChanged?: () => void;
}) {
  return <div className="max-w-5xl mx-auto px-4 sm:px-6 py-7 space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="font-serif text-3xl font-semibold">Vouchers</h1>
      <div className="view-switch" role="group" aria-label="Vouchers section">
        <button type="button" aria-pressed={view === "wallet"} onClick={() => onViewChange("wallet")}>Wallet</button>
        <button type="button" aria-pressed={view === "limits"} onClick={() => onViewChange("limits")}>Bonus limits</button>
      </div>
    </div>
    {view === "wallet" ? <VoucherWallet onChanged={onChanged} /> : <VoucherRoom openCurrent={openCurrent} />}
  </div>;
}

function VoucherWallet({ onChanged }: { onChanged?: () => void }) {
  const { data, loading, error: fetchError } = useVouchersAll();
  const [view, setView] = useState<View>("Current");
  const [search, setSearch] = useState("");
  const [brand, setBrand] = useState("");
  const [sort, setSort] = useState<Order>("Expiry first");
  const [includeExpired, setIncludeExpired] = useState(false);
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const [form, setForm] = useState<{ id: string; initial: VoucherForm; existing: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const writeInFlight = useRef(false);
  const today = istDay(new Date());

  useEffect(() => {
    try {
      const stored: unknown = JSON.parse(sessionStorage.getItem(walletViewKey) ?? "null");
      if (!stored || typeof stored !== "object") return;
      const saved = stored as Record<string, unknown>;
      if (views.includes(saved.view as View)) setView(saved.view as View);
      if (sortModes.includes(saved.sort as Order)) setSort(saved.sort as Order);
      if (typeof saved.search === "string") setSearch(saved.search);
      if (typeof saved.brand === "string") setBrand(saved.brand);
      if (typeof saved.includeExpired === "boolean") setIncludeExpired(saved.includeExpired);
    } catch (error) { console.warn("Couldn’t restore voucher filters.", error); }
  }, []);

  function filters(update: Partial<{ view: View; search: string; brand: string; sort: Order; includeExpired: boolean }>) {
    if (update.view !== undefined) setView(update.view);
    if (update.search !== undefined) setSearch(update.search);
    if (update.brand !== undefined) setBrand(update.brand);
    if (update.sort !== undefined) setSort(update.sort);
    if (update.includeExpired !== undefined) setIncludeExpired(update.includeExpired);
    setPage(1);
    try { sessionStorage.setItem(walletViewKey, JSON.stringify({ view, search, brand, sort, includeExpired, ...update })); }
    catch (error) { console.warn("Couldn’t remember voucher filters.", error); }
  }

  const items = useMemo(() => voucherWalletItems(data?.vouchers ?? [], data?.savedVouchers ?? [], today), [data, today]);
  const brands = useMemo(() => [...new Set(items.map(item => item.brand))].sort((a, b) => a.localeCompare(b)), [items]);
  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("en-IN");
    return items.filter(item => {
      if (view === "Current" && (item.expired || item.archived || walletItemIsUsed(item) || walletItemNeedsReview(item))) return false;
      if (view === "Starred" && !item.starred) return false;
      if (view === "Review" && (!walletItemNeedsReview(item) || item.expired && !includeExpired)) return false;
      if (view === "History" && !(item.expired || item.archived || walletItemIsUsed(item))) return false;
      if (brand && item.brand !== brand) return false;
      const codeTail = item.source.row.code?.slice(-4);
      return !query || [item.brand, item.title, item.notes, codeTail].some(value => value?.toLocaleLowerCase("en-IN").includes(query));
    }).sort((a, b) => {
      if (sort === "Recently added") return b.added.localeCompare(a.added);
      if (sort === "Brand A–Z") return a.brand.localeCompare(b.brand);
      if (sort === "Highest value") return (b.value ?? -1) - (a.value ?? -1);
      return (a.expires ?? "9999").localeCompare(b.expires ?? "9999") || b.added.localeCompare(a.added);
    });
  }, [items, search, brand, view, includeExpired, sort]);
  const reviewCount = items.filter(item => !item.expired && walletItemNeedsReview(item)).length;
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE));
  const currentPage = Math.min(page, pageCount);
  const loadError = data?.error ?? fetchError;
  const itemKey = (item: WalletItem) => `${item.source.kind}:${item.id}`;

  async function change(method: "POST" | "PATCH" | "DELETE", input?: unknown, id?: string) {
    if (writeInFlight.current) return false;
    setError(null);
    setBusy(true);
    writeInFlight.current = true;
    try {
      const result = await fetch(id ? `/api/vouchers?id=${encodeURIComponent(id)}` : "/api/vouchers", {
        method, headers: { "Content-Type": "application/json" }, body: input === undefined ? undefined : JSON.stringify(input),
      });
      if (!result.ok) {
        const response = await result.json().catch(() => null);
        setError(response?.error || "Couldn’t save the voucher change. Please retry.");
        return false;
      }
      await refreshVouchersAfterChange();
      window.dispatchEvent(new Event(voucherChangeEvent));
      onChanged?.();
      return true;
    } catch {
      setError("Couldn’t reach cardIQ. Please retry.");
      return false;
    } finally { writeInFlight.current = false; setBusy(false); }
  }

  async function saveForm(value: VoucherForm) {
    if (!form) return;
    const voucher = { ...value, quantity: Number(value.quantity) };
    const saved = form.existing
      ? await change("PATCH", { kind: "saved", id: form.id, action: "edit", value: voucher })
      : await change("POST", { id: form.id, voucher });
    if (!saved) return;
    if (!form.existing) filters({ view: "All", search: value.brand.trim(), brand: "", sort: "Recently added" });
    setOpen(`saved:${form.id}`);
    setForm(null);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-end gap-3">
        <button type="button" className={primary} disabled={data?.savedAvailable !== true || busy}
          onClick={() => { setError(null); setForm({ id: newVoucherId(), initial: blank, existing: false }); }}>Add voucher</button>
      </div>
      {error && <div role="alert" className="rounded-xl border border-ruby/30 bg-peach p-3 text-sm text-ruby">{error}</div>}
      {form && <VoucherEditor key={form.id} initial={form.initial} existing={form.existing} busy={busy} onClose={() => { setForm(null); setError(null); }} onSave={saveForm} />}
      {data && data.walletReady === false && <p className="rounded-xl border border-rim bg-surface p-3 text-sm">Voucher decisions and stars will be available once the wallet database update is installed.</p>}
      <div role="group" aria-label="Voucher views" className="view-switch flex-wrap">
        {views.map(option => <button type="button" key={option} aria-pressed={view === option} onClick={() => filters({ view: option })}>
          {option}{option === "Review" && ` (${reviewCount})`}
        </button>)}
      </div>
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(9rem,1fr)_minmax(9rem,1fr)]">
        <input type="search" aria-label="Search vouchers" className={control} placeholder="Search brand, note or code ending…" value={search} onChange={e => filters({ search: e.target.value })} />
        <WalletSelect aria-label="Voucher brand" value={brand} onChange={e => filters({ brand: e.target.value })}>
          <option value="">All brands</option>{brands.map(value => <option key={value} value={value}>{value}</option>)}
        </WalletSelect>
        <WalletSelect aria-label="Sort vouchers" value={sort} onChange={e => filters({ sort: e.target.value as Order })}>
          {sortModes.map(value => <option key={value}>{value}</option>)}
        </WalletSelect>
      </div>
      {view === "Review" && <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-peach p-3 text-sm">
        <p>These look fully used. Open one to see the evidence before deciding.</p>
        <label className="inline-flex min-h-11 items-center gap-2"><input type="checkbox" checked={includeExpired} onChange={e => filters({ includeExpired: e.target.checked })} /> Include expired</label>
      </div>}
      {loading && !data ? <p role="status" className="text-sm">Loading vouchers…</p> : loadError ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ruby/30 bg-surface p-3 text-sm">
          {loadError === "missing_vouchers_table" ? "The voucher ledger still needs to be set up." : loadError}
          <button type="button" className={button} onClick={() => void refreshVouchersAll()}>Retry</button>
        </div>
      ) : filtered.length === 0 ? <p className="rounded-xl border border-rim bg-surface p-5 text-sm">No vouchers match this view.</p> : (
        <>
          <div className="divide-y divide-wire overflow-hidden rounded-2xl border border-rim bg-surface shadow-card">
            {filtered.slice((currentPage - 1) * PAGE, currentPage * PAGE).map(item => {
              const key = itemKey(item);
              const enabled = item.source.kind === "purchased" ? data?.walletReady === true : data?.savedWalletReady === true;
              const expanded = open === key;
              return <article key={key} aria-label={item.brand}>
                <div className="flex items-start gap-2 p-3 sm:p-4">
                  <button type="button" disabled={busy || !enabled} aria-label={`Star ${item.brand}`} aria-pressed={item.starred}
                    className={`${button} shrink-0 text-lg ${item.starred ? "bg-peach text-gold" : ""}`}
                    onClick={() => void change("PATCH", { kind: item.source.kind, id: item.id, action: "star", value: !item.starred })}>
                    <span aria-hidden="true">{item.starred ? "★" : "☆"}</span>
                  </button>
                  <button type="button" aria-expanded={expanded} className="flex min-h-11 min-w-0 flex-1 flex-wrap justify-between gap-x-3 gap-y-1 rounded-lg px-2 py-1.5 text-left hover:bg-raised"
                    onClick={() => setOpen(expanded ? null : key)}>
                    <span className="min-w-0 flex-1">
                      <span className="block break-words font-semibold text-mist">{item.brand}{item.title && ` · ${item.title}`}</span>
                      <span className={`block text-sm ${walletItemNeedsReview(item) ? "text-amber" : "text-mist/85"}`}>{stateLabel(item)}</span>
                      <span className={`block text-xs ${item.expired ? "text-ruby" : "text-mist/85"}`}>{item.expires ? `${item.expired ? "Expired" : "Expires"} ${date(item.expires)}` : item.expired ? "Marked expired" : "Expiry unknown"}{item.archived && " · Archived"}</span>
                    </span>
                    <span className="shrink-0 text-right text-sm font-semibold tabular-nums">
                      {item.value === null ? "" : inr(item.value)} <span aria-hidden="true">{expanded ? "▴" : "▾"}</span>
                      {item.value !== null && <span className="block text-xs font-normal text-mist/80">{item.source.kind === "purchased" ? "Face value" : "Saved value"}</span>}
                    </span>
                  </button>
                </div>
                {expanded && <WalletDetails key={`${key}:${item.notes ?? ""}`} item={item} enabled={enabled} busy={busy}
                  onPatch={(action, value) => void change("PATCH", { kind: item.source.kind, id: item.id, action, value })}
                  onEdit={() => { if (item.source.kind === "saved") setForm({ id: item.id, initial: fromSaved(item.source.row), existing: true }); }}
                  onRemove={() => { if (window.confirm("Remove this saved voucher?")) void change("DELETE", undefined, item.id); }} />}
              </article>;
            })}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span role="status">{filtered.length.toLocaleString("en-IN")} voucher{filtered.length === 1 ? "" : "s"}</span>
            {pageCount > 1 && <div className="flex items-center gap-2">
              <button type="button" className={button} disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>Previous</button>
              <span>{currentPage} of {pageCount}</span>
              <button type="button" className={button} disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)}>Next</button>
            </div>}
          </div>
        </>
      )}
    </div>
  );
}
