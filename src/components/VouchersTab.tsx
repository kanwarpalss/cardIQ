"use client";

import { useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import dynamic from "next/dynamic";
import { fmtDate, fmtRupees } from "@/lib/format";
import { VOUCHER_TYPE_LABELS } from "@/lib/redemptions";
import { istDay } from "@/lib/rewards/dates";
import { patchVouchersAll, refreshVouchersAfterChange, refreshVouchersAll, useVouchersAll, voucherChangeEvent } from "@/lib/vouchers-cache";
import VoucherRoom, { MonthlyVoucherRoom } from "./VoucherRoom";
import type { BonusPanel } from "./PortalBonusPanels";
import { NavIcon } from "./AppNavigation";
import {
  groupWalletPurchases, VOUCHER_BULK_LIMIT, VOUCHER_REVIEW_LIMIT, voucherWalletItems, walletItemCanSetUsage, walletItemIsUsed,
  walletItemKey, walletItemNeedsReview, walletReviewShortlist, walletUsageReason, type SavedVoucher, type VoucherUse, type WalletItem,
} from "@/lib/voucher-wallet";
import { Alert } from "./HideAlert";

const PAGE = 12;
const walletViewKey = "cardiq:voucher-wallet:view";
const reviewKey = "cardiq:voucher-wallet:review";
const control = "min-h-11 w-full min-w-0 rounded-lg border border-rim bg-ink px-3 py-2 text-sm text-mist";
const button = "min-h-11 rounded-lg border border-rim px-3 py-2 text-sm font-medium text-teal hover:bg-raised disabled:opacity-50";
const primary = "min-h-11 rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";
const views = ["Current", "Starred", "Review", "History", "All"] as const;
type View = typeof views[number];
const sortModes = ["Priority", "Expiry first", "Recently added", "Brand A–Z", "Highest value"] as const;
type Order = typeof sortModes[number];
const recordedLabels = {
  used: "Used · receipt or manual match",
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

function VoucherIcon({ brand }: { brand: string }) {
  const type = /pharm|health/i.test(brand) ? "health" : /basket|blinkit|grocery|instamart/i.test(brand) ? "groceries"
    : /shell|fuel/i.test(brand) ? "fuel" : "retail";
  const tones = { health: "bg-sage text-teal", groceries: "bg-sage text-teal", fuel: "bg-peach text-amber", retail: "summary-lilac" };
  return <span aria-hidden="true" className={`grid size-9 shrink-0 place-items-center rounded-lg [&_svg]:size-5 ${tones[type]}`}>
    {type === "health" ? <span className="text-xl">+</span>
      : type === "groceries" ? <NavIcon tab="Orders" /> : <NavIcon tab="Vouchers" />}
  </span>;
}

function VoucherCheck({ checked, disabled, label, onChange }: {
  checked: boolean; disabled: boolean; label: string; onChange: () => void;
}) {
  return <label className="grid size-11 shrink-0 place-items-center rounded-lg hover:bg-raised">
    <input type="checkbox" aria-label={label} checked={checked} disabled={disabled} onChange={onChange}
      className="size-4 accent-teal" />
  </label>;
}

function WalletDetails({ item, enabled, busy, onPatch, onEdit, onRemove }: {
  item: WalletItem; enabled: boolean; busy: boolean;
  onPatch: (action: "usage" | "notes", value: string | null) => void; onEdit: () => void; onRemove: () => void;
}) {
  const [notes, setNotes] = useState(item.notes ?? "");
  const [editNotes, setEditNotes] = useState(false);
  const source = item.source;
  const reason = walletUsageReason(item);
  return (
    <div className="space-y-3 border-t border-wire bg-raised/40 px-4 py-3 text-sm">
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-mist/80">
        {source.kind === "purchased" ? <>
          <span>Bought {date(source.row.purchased_at)}</span>
          {source.row.code && <span>Code ends in {source.row.code.slice(-4)}</span>}
          {source.row.funding_source === "amazon_pay" ? <span>Funded via Amazon Pay</span> :
            source.row.funding_txn && <span>Funding charge {fmtRupees(source.row.funding_txn.amount_inr)} · card ••{source.row.funding_txn.card_last4}</span>}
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
          {reason && !["used", "likely-used", "likely-some-use"].includes(item.recorded) && <p>{reason}.</p>}
          <ul className="space-y-1">
            {source.row.spends.map((spend, index) => <li key={index} className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 break-words">{spend.merchant} · {date(spend.orderAt)} · {spend.evidence === "manual" ? "Manually matched" :
                spend.evidence === "email" ? "Receipt evidence" : spend.evidence === "inferred_split" ? "Inferred split" :
                  spend.evidence === "inferred_fifo" ? "Likely match" : "Evidence unknown"}</span>
              <span className="shrink-0 tabular-nums">{spend.amount < 0 ? "+" : "−"}{fmtRupees(Math.abs(spend.amount))}</span>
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
        {walletItemCanSetUsage(item) && item.marked !== "used" && <button type="button" className={button} disabled={!enabled || busy} onClick={() => onPatch("usage", "used")}>Mark used</button>}
        {walletItemCanSetUsage(item) && item.marked !== "unused" && <button type="button" className={button} disabled={!enabled || busy} onClick={() => onPatch("usage", "unused")}>Mark unused</button>}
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

export type VoucherView = "wallet" | "limits" | "finder";
const VoucherFinder = dynamic(() => import("./VoucherFinder"), { loading: () => <p role="status">Loading voucher finder…</p> });

function VouchersHeader({ view, onViewChange, addVoucher, addDisabled }: {
  view: VoucherView; onViewChange: (view: VoucherView) => void; addVoucher?: () => void; addDisabled?: boolean;
}) {
  return <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 sm:flex sm:flex-wrap sm:gap-3">
    <h1 className="font-serif text-3xl font-semibold">Vouchers</h1>
    {addVoucher && <button type="button" className={`${primary} sm:order-3`} disabled={addDisabled} onClick={addVoucher}>Add voucher</button>}
    <div className="view-switch cards-view-switch col-span-2 row-start-2 sm:order-2 sm:ml-auto" role="group" aria-label="Vouchers section">
      <button type="button" aria-pressed={view === "wallet"} onClick={() => onViewChange("wallet")}>Wallet</button>
      <button type="button" aria-pressed={view === "finder"} onClick={() => onViewChange("finder")}>Find vouchers</button>
      <button type="button" aria-pressed={view === "limits"} onClick={() => onViewChange("limits")}>Portal bonuses</button>
    </div>
  </div>;
}

export default function VouchersTab({ view, openCurrent, onViewChange, onChanged }: {
  view: VoucherView; openCurrent: boolean; onViewChange: (view: VoucherView, currentMonth?: boolean, panel?: BonusPanel) => void; onChanged?: () => void;
}) {
  return <div className="max-w-5xl mx-auto px-4 sm:px-6 py-7 space-y-4">
    {view === "wallet" ? <VoucherWallet onChanged={onChanged} onViewChange={onViewChange} /> : <>
      <VouchersHeader view={view} onViewChange={onViewChange} />
      {view === "finder" ? <VoucherFinder /> : <VoucherRoom openCurrent={openCurrent} onOpenWallet={() => onViewChange("wallet")} />}
    </>}
  </div>;
}

function VoucherWallet({ onChanged, onViewChange }: {
  onChanged?: () => void; onViewChange: (view: VoucherView, currentMonth?: boolean, panel?: BonusPanel) => void;
}) {
  const { data, loading, error: fetchError } = useVouchersAll();
  const [view, setView] = useState<View>("Current");
  const [search, setSearch] = useState("");
  const [brand, setBrand] = useState("");
  const [sort, setSort] = useState<Order>("Expiry first");
  const [reviewKeys, setReviewKeys] = useState<string[] | null>(null);
  const [restored, setRestored] = useState(false);
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const [openGroups, setOpenGroups] = useState<Set<string>>(() => new Set());
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [bulkMessage, setBulkMessage] = useState<string | null>(null);
  const [retryBulk, setRetryBulk] = useState<VoucherUse | null>(null);
  const [form, setForm] = useState<{ id: string; initial: VoucherForm; existing: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const writeInFlight = useRef(false);
  const today = istDay(new Date());

  useEffect(() => {
    try {
      const review = JSON.parse(sessionStorage.getItem(reviewKey) ?? "null");
      if (review?.day === today && Array.isArray(review.keys)) {
        setReviewKeys(review.keys.filter((key: unknown) => typeof key === "string").slice(0, VOUCHER_REVIEW_LIMIT));
      } else {
        setReviewKeys(null);
      }
      const stored: unknown = JSON.parse(sessionStorage.getItem(walletViewKey) ?? "null");
      if (!stored || typeof stored !== "object") return;
      const saved = stored as Record<string, unknown>;
      if (views.includes(saved.view as View)) setView(saved.view as View);
      if (sortModes.includes(saved.sort as Order)) setSort(saved.sort as Order);
      if (typeof saved.search === "string") setSearch(saved.search);
      if (typeof saved.brand === "string") setBrand(saved.brand);
      if (typeof saved.page === "number" && Number.isInteger(saved.page) && saved.page >= 1) setPage(saved.page);
      if (Array.isArray(saved.openGroups)) setOpenGroups(new Set(saved.openGroups.filter(key => typeof key === "string")));
    } catch (error) { console.warn("Couldn’t restore voucher filters.", error); }
    finally { setRestored(true); }
  }, [today]);

  function remember(update: Partial<{ view: View; search: string; brand: string; sort: Order; page: number; openGroups: string[] }>) {
    try { sessionStorage.setItem(walletViewKey, JSON.stringify({ view, search, brand, sort, page, openGroups: [...openGroups], ...update })); }
    catch (error) { console.warn("Couldn’t remember voucher filters.", error); }
  }

  function clearSelection() {
    setSelected(new Set());
    setRetryBulk(null);
    setBulkMessage(null);
  }

  function filters(update: Partial<{ view: View; search: string; brand: string; sort: Order }>) {
    if (update.view !== undefined) setView(update.view);
    if (update.search !== undefined) setSearch(update.search);
    if (update.brand !== undefined) setBrand(update.brand);
    if (update.sort !== undefined) setSort(update.sort);
    setPage(1);
    clearSelection();
    remember({ ...update, page: 1 });
  }

  const items = useMemo(() => voucherWalletItems(data?.vouchers ?? [], data?.savedVouchers ?? [], today), [data, today]);
  const brands = useMemo(() => [...new Set(items.map(item => item.brand))].sort((a, b) => a.localeCompare(b)), [items]);
  const topReview = useMemo(() => walletReviewShortlist(items, today), [items, today]);
  useEffect(() => {
    if (!restored || view !== "Review" || !data || data.error || reviewKeys !== null || !topReview.length) return;
    const keys = topReview.map(walletItemKey);
    setReviewKeys(keys);
    try { sessionStorage.setItem(reviewKey, JSON.stringify({ day: today, keys })); }
    catch (error) { console.warn("Couldn’t remember today’s voucher review.", error); }
  }, [view, data, reviewKeys, restored, today, topReview]);
  const review = useMemo(() => {
    if (reviewKeys === null) return topReview;
    const byKey = new Map(items.filter(walletItemNeedsReview).map(item => [walletItemKey(item), item]));
    return reviewKeys.flatMap(key => byKey.get(key) ?? []);
  }, [reviewKeys, topReview, items]);
  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("en-IN");
    return (view === "Review" ? review : items).filter(item => {
      if (view === "Current" && (item.expired || item.archived || walletItemIsUsed(item) || walletItemNeedsReview(item))) return false;
      if (view === "Starred" && !item.starred) return false;
      if (view === "History" && !(item.expired || item.archived || walletItemIsUsed(item))) return false;
      if (brand && item.brand !== brand) return false;
      const codeTail = item.source.row.code?.slice(-4);
      return !query || [item.brand, item.title, item.notes, codeTail].some(value => value?.toLocaleLowerCase("en-IN").includes(query));
    }).sort((a, b) => {
      if (view === "Review" && sort === "Priority") return 0;
      if (sort === "Recently added") return b.added.localeCompare(a.added);
      if (sort === "Brand A–Z") return a.brand.localeCompare(b.brand);
      if (sort === "Highest value") return (b.value ?? -1) - (a.value ?? -1);
      return (a.expires ?? "9999").localeCompare(b.expires ?? "9999") || b.added.localeCompare(a.added);
    });
  }, [items, review, search, brand, view, sort]);
  const groups = useMemo(() => groupWalletPurchases(filtered), [filtered]);
  const pageSize = view === "Review" ? VOUCHER_REVIEW_LIMIT : PAGE;
  const pageCount = Math.max(1, Math.ceil(groups.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const visibleGroups = groups.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const selectedItems = visibleGroups.flatMap(group => group.items).filter(item =>
    selected.has(walletItemKey(item)) && walletItemCanSetUsage(item));
  const loadError = data?.error ?? fetchError;

  function setSelection(members: WalletItem[], add: boolean) {
    const next = new Set(selectedItems.map(walletItemKey));
    for (const item of members) {
      if (add) next.add(walletItemKey(item));
      else next.delete(walletItemKey(item));
    }
    if (next.size > VOUCHER_BULK_LIMIT) {
      setBulkMessage(`Select up to ${VOUCHER_BULK_LIMIT} vouchers at a time.`);
      return;
    }
    setSelected(next);
    setRetryBulk(null);
    setBulkMessage(null);
  }

  function toggleGroup(key: string) {
    const next = new Set(openGroups);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setOpenGroups(next);
    remember({ openGroups: [...next] });
  }

  async function saveSelection(value: VoucherUse) {
    if (!selectedItems.length || writeInFlight.current) return;
    writeInFlight.current = true;
    setBusy(true);
    setBulkMessage(null);
    setRetryBulk(null);
    const targets = selectedItems.map(item => ({ kind: item.source.kind, id: item.id }));
    try {
      const response = await fetch("/api/vouchers", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "bulk-usage", value, targets }),
      });
      const result = await response.json();
      if (!Array.isArray(result?.updated)) throw new Error("Invalid save response");
      const sent = new Set(selectedItems.map(walletItemKey));
      const updated = new Set<string>();
      for (const target of result.updated) {
        const key = `${target?.kind}:${target?.id}`;
        if (sent.has(key)) updated.add(key);
      }
      if (updated.size) {
        patchVouchersAll(previous => ({
          ...previous,
          vouchers: previous.vouchers.map(row => updated.has(`purchased:${row.id}`) ? { ...row, wallet_status: value } : row),
          savedVouchers: previous.savedVouchers?.map(row => updated.has(`saved:${row.id}`) ? { ...row, status: value, wallet_reviewed: true } : row),
        }));
        window.dispatchEvent(new Event(voucherChangeEvent));
        onChanged?.();
      }
      setSelected(new Set([...sent].filter(key => !updated.has(key))));
      const incomplete = sent.size - updated.size;
      if (incomplete && result.error) setRetryBulk(value);
      setBulkMessage(`${updated.size} marked ${value}.${incomplete ? ` ${incomplete} ${result.error ? "couldn’t be saved" : "no longer editable"}.` : ""}`);
      if (updated.size || incomplete) await refreshVouchersAfterChange();
    } catch {
      setBulkMessage("Couldn’t read the result of that change.");
      setRetryBulk(value);
      await refreshVouchersAfterChange();
    } finally {
      setBusy(false);
      writeInFlight.current = false;
    }
  }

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

  function canChange(item: WalletItem) {
    return item.source.kind === "purchased" ? data?.walletReady === true : data?.savedWalletReady === true;
  }

  function voucherRow(item: WalletItem, grouped: boolean, day: string | null) {
    const key = walletItemKey(item);
    const enabled = canChange(item);
    const expanded = open === key;
    const reason = walletUsageReason(item);
    const label = item.source.row.code ? `${item.brand} ending ${item.source.row.code.slice(-4)}`
      : `${item.brand}${item.title ? ` · ${item.title}` : ""}`;
    return <article key={key} aria-label={label} className={grouped ? "border-t border-wire" : ""}>
      <div className="flex items-start gap-1.5 p-2 sm:gap-3 sm:p-3">
        {selecting && <VoucherCheck checked={selected.has(key)} disabled={busy || !enabled || !walletItemCanSetUsage(item)}
          label={`Select ${label}`} onChange={() => setSelection([item], !selected.has(key))} />}
        {!grouped && !selecting && <div className="pt-1"><VoucherIcon brand={item.brand} /></div>}
        <button type="button" aria-expanded={expanded} className="flex min-h-11 min-w-0 flex-1 flex-wrap items-start justify-between gap-x-3 gap-y-1 rounded-lg px-2 py-1.5 text-left hover:bg-raised"
          onClick={() => setOpen(expanded ? null : key)}>
          <span className="min-w-0 flex-1 basis-32">
            <span className="block break-words font-semibold text-mist">
              {grouped ? item.source.row.code ? `Ends in ${item.source.row.code.slice(-4)}` : "Voucher"
                : `${item.brand}${item.title ? ` · ${item.title}` : ""}`}
            </span>
            <span className={`mt-0.5 block text-sm font-medium ${walletItemNeedsReview(item) ? "text-amber" : "text-mist"}`}>{stateLabel(item)}</span>
            {reason && (item.recorded === "likely-used" || item.recorded === "likely-some-use") &&
              <span className="block text-sm text-mist/85">{reason}</span>}
            <span className={`block text-sm ${item.expired ? "text-ruby" : "text-mist/85"}`}>
              {!grouped && day && `Bought ${date(day)} · `}
              {item.expires ? `${item.expired ? "Expired" : "Expires"} ${date(item.expires)}`
                : item.expired ? "Marked expired" : "Expiry unknown"}{item.archived && " · Archived"}
            </span>
          </span>
          <span className="shrink-0 text-right text-sm font-semibold tabular-nums">
            {item.value !== null && fmtRupees(item.value)} <span aria-hidden="true">{expanded ? "▴" : "▾"}</span>
            {item.value !== null && <span className="block text-xs font-normal text-mist/85">{item.source.kind === "purchased" ? "Face value" : "Saved value"}</span>}
          </span>
        </button>
        <button type="button" disabled={busy || !enabled} aria-label={`Star ${label}`} aria-pressed={item.starred}
          className={`grid size-11 shrink-0 place-items-center rounded-lg text-xl text-teal hover:bg-raised disabled:opacity-50 ${item.starred ? "bg-peach text-gold" : ""}`}
          onClick={() => void change("PATCH", { kind: item.source.kind, id: item.id, action: "star", value: !item.starred })}>
          <span aria-hidden="true">{item.starred ? "★" : "☆"}</span>
        </button>
      </div>
      {expanded && <WalletDetails key={`${key}:${item.notes ?? ""}`} item={item} enabled={enabled} busy={busy}
        onPatch={(action, value) => void change("PATCH", { kind: item.source.kind, id: item.id, action, value })}
        onEdit={() => { if (item.source.kind === "saved") setForm({ id: item.id, initial: fromSaved(item.source.row), existing: true }); }}
        onRemove={() => { if (window.confirm("Remove this saved voucher?")) void change("DELETE", undefined, item.id); }} />}
    </article>;
  }

  return (
    <div className="space-y-4">
      <VouchersHeader view="wallet" onViewChange={onViewChange} addDisabled={data?.savedAvailable !== true || busy}
        addVoucher={() => { setError(null); setForm({ id: newVoucherId(), initial: blank, existing: false }); }} />
      <MonthlyVoucherRoom onOpen={() => onViewChange("limits", true, "room")} />
      {error && <div role="alert" className="rounded-xl border border-ruby/30 bg-peach p-3 text-sm text-ruby">{error}</div>}
      {form && <VoucherEditor key={form.id} initial={form.initial} existing={form.existing} busy={busy} onClose={() => { setForm(null); setError(null); }} onSave={saveForm} />}
      {data && data.walletReady === false && <p className="rounded-xl border border-rim bg-surface p-3 text-sm">Voucher decisions and stars will be available once the wallet database update is installed.</p>}
      <div role="group" aria-label="Voucher views" className="view-switch flex-wrap [&>button]:!px-2 sm:[&>button]:!px-3">
        {views.map(option => <button type="button" key={option} disabled={busy} aria-pressed={view === option}
          onClick={() => filters({ view: option, sort: option === "Review" ? "Priority" : sort === "Priority" ? "Expiry first" : sort })}>
          {option}{option === "Review" && ` (${review.length})`}
        </button>)}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <input type="search" disabled={busy} aria-label="Search vouchers" className={`${control} col-span-2 sm:col-span-1`} placeholder="Search brand, note or code ending…" value={search} onChange={e => filters({ search: e.target.value })} />
        <WalletSelect aria-label="Voucher brand" disabled={busy} value={brand} onChange={e => filters({ brand: e.target.value })}>
          <option value="">All brands</option>{brands.map(value => <option key={value} value={value}>{value}</option>)}
        </WalletSelect>
        <WalletSelect aria-label="Sort vouchers" disabled={busy} value={sort} onChange={e => filters({ sort: e.target.value as Order })}>
          {sortModes.filter(value => view === "Review" || value !== "Priority").map(value => <option key={value}>{value}</option>)}
        </WalletSelect>
      </div>
      {filtered.length > 0 && !loadError && <div className={`flex flex-wrap items-center gap-2 ${selecting ? "rounded-xl border border-rim bg-sage p-2" : view === "Review" ? "rounded-xl bg-peach px-3 py-2" : ""}`}>
        {view === "Review" && !selecting && <p className="min-w-0 flex-1 basis-40 text-sm">
          Likely redemptions. Open a voucher to see the match before deciding.
        </p>}
        <button type="button" className={`${button} bg-surface`} disabled={busy} aria-pressed={selecting} onClick={() => {
          setSelecting(!selecting);
          clearSelection();
        }}>{selecting ? "Done selecting" : "Select vouchers"}</button>
        {selecting && <>
          <span role="status" className="px-1 text-sm font-medium">{selectedItems.length} selected</span>
          <button type="button" className={button} disabled={!selectedItems.length || busy} onClick={() => void saveSelection("used")}>Mark selected used</button>
          <button type="button" className={button} disabled={!selectedItems.length || busy} onClick={() => void saveSelection("unused")}>Mark selected unused</button>
        </>}
      </div>}
      {bulkMessage && <div role={retryBulk ? "alert" : "status"} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rim bg-surface px-3 py-2 text-sm">
        <span>{bulkMessage}</span>
        {retryBulk && selectedItems.length > 0 && <button type="button" className={button} disabled={busy} onClick={() => void saveSelection(retryBulk)}>Retry remaining</button>}
      </div>}
      {loading && !data ? <p role="status" className="text-sm">Loading vouchers…</p> : loadError ? (
        <Alert id="vouchers-load" what="vouchers couldn’t load" className="flex flex-wrap items-center gap-2 rounded-xl border border-ruby/30 bg-surface p-3 text-sm"
          quiet={<>Your vouchers aren’t loaded. <button type="button" onClick={() => void refreshVouchersAll()}>Try again</button></>}>
          <span className="flex-1">{loadError === "missing_vouchers_table" ? "The voucher ledger still needs to be set up." : loadError}</span>
          <button type="button" className={button} onClick={() => void refreshVouchersAll()}>Retry</button>
        </Alert>
      ) : filtered.length === 0 ? <p className="rounded-xl border border-rim bg-surface p-5 text-sm">No vouchers match this view.</p> : (
        <>
          <div className="space-y-2">
            {visibleGroups.map(group => {
              const { key, brand: groupBrand, items: members, day } = group;
              const expanded = openGroups.has(key) || members.some(item => walletItemKey(item) === open);
              const allowed = members.filter(item => canChange(item) && walletItemCanSetUsage(item));
              const allSelected = allowed.length > 0 && allowed.every(item => selected.has(walletItemKey(item)));
              const selectedInGroup = allowed.filter(item => selected.has(walletItemKey(item))).length;
              const labels = new Map<string, number>();
              for (const item of members) labels.set(stateLabel(item), (labels.get(stateLabel(item)) ?? 0) + 1);
              const breakdown = [...labels].map(([label, count]) => `${count} ${label.toLocaleLowerCase("en-IN")}`).join(" · ");
              return <div key={key} className="overflow-hidden rounded-xl border border-rim bg-surface shadow-card">
                {members.length === 1 ? voucherRow(members[0], false, day) : <>
                  <div className="flex items-center gap-1.5 bg-raised/55 px-2 py-1.5 sm:gap-3 sm:px-3">
                    {selecting && <VoucherCheck checked={allSelected} disabled={busy || !allowed.length}
                      label={`Select this ${groupBrand} purchase group`} onChange={() => setSelection(allowed, !allSelected)} />}
                    <button type="button" aria-expanded={expanded} className="flex min-h-11 min-w-0 flex-1 items-start gap-2 rounded-lg px-1 py-1 text-left hover:bg-raised"
                      onClick={() => { if (expanded) setOpen(null); if (openGroups.has(key) || !expanded) toggleGroup(key); }}>
                      <VoucherIcon brand={groupBrand} />
                      <span className="min-w-0 flex-1">
                        <span className="block break-words font-semibold">{groupBrand}</span>
                        <span className="block text-sm text-mist/85">{date(day ?? "")} · {members.length} vouchers{selecting && selectedInGroup > 0 && ` · ${selectedInGroup} selected`}</span>
                        <span className="block text-sm text-mist/85">{breakdown}</span>
                      </span>
                      <span className="shrink-0 text-right text-sm font-semibold tabular-nums">
                        {fmtRupees(members.reduce((total, item) => total + (item.value ?? 0), 0))} <span aria-hidden="true">{expanded ? "▴" : "▾"}</span>
                        <span className="block text-xs font-normal text-mist/85">Face value</span>
                      </span>
                    </button>
                  </div>
                  {expanded && members.map(item => voucherRow(item, true, null))}
                </>}
              </div>;
            })}
          </div>
          {(view !== "Review" || search.trim() || brand || pageCount > 1) && <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span role="status">{filtered.length.toLocaleString("en-IN")} voucher{filtered.length === 1 ? "" : "s"}</span>
            {pageCount > 1 && <div className="flex items-center gap-2">
              <button type="button" className={button} disabled={busy || currentPage <= 1} onClick={() => { clearSelection(); setPage(currentPage - 1); remember({ page: currentPage - 1 }); }}>Previous</button>
              <span>{currentPage} of {pageCount}</span>
              <button type="button" className={button} disabled={busy || currentPage >= pageCount} onClick={() => { clearSelection(); setPage(currentPage + 1); remember({ page: currentPage + 1 }); }}>Next</button>
            </div>}
          </div>}
        </>
      )}
    </div>
  );
}
