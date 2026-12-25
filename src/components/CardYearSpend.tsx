"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { CARD_REGISTRY } from "@/lib/cards/registry";
import type { CardYearAccount } from "@/lib/card-year-spend";
import { fmtDate } from "@/lib/format";
import { CardFace } from "./CardVisual";

type SpendData = { accounts: CardYearAccount[]; editsAvailable: boolean };
type Sort = "card" | "spend";
const money = new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", minimumFractionDigits: 0, maximumFractionDigits: 2,
});
const moneyWithPaise = new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2,
});
const formatAmount = (value: number) => (Number.isInteger(value) ? money : moneyWithPaise).format(value);
const labelFor = (card: CardYearAccount["card"]) =>
  card.nickname || CARD_REGISTRY[card.product_key]?.display_name || card.product_key;
const currentPurchases = (account: CardYearAccount) => account.years[0].override?.purchases_inr ?? account.years[0].purchases;
const control = "min-h-10 rounded-lg border border-rim bg-ink px-3 py-2 text-sm text-mist";
const action = "min-h-10 rounded-lg border border-rim px-3 text-xs text-gold hover:border-gold/50 disabled:opacity-50";
const months = Array.from({ length: 12 }, (_, index) =>
  new Intl.DateTimeFormat("en-IN", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2000, index, 1))));
const sortKey = "cardiq:card-year-sort:v1";

function readView(key: string) {
  try { return sessionStorage.getItem(key); } catch { return null; }
}
function rememberView(key: string, value: string) {
  try { sessionStorage.setItem(key, value); } catch { /* the view still works without storage */ }
}

export default function CardYearSpend() {
  const [data, setData] = useState<SpendData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sort, setSort] = useState<Sort>("card");
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch("/api/cards/year-spend", { cache: "no-store", signal });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error);
      if (!signal?.aborted) { setData(result); setError(null); }
    } catch (e) {
      if (!signal?.aborted) setError(e instanceof Error && e.message ? e.message : "Couldn't load card years.");
    }
  }, []);
  useEffect(() => {
    const abort = new AbortController();
    if (readView(sortKey) === "spend") setSort("spend");
    void load(abort.signal);
    return () => abort.abort();
  }, [load]);

  const accounts = [...(data?.accounts ?? [])].sort((a, b) =>
    (sort === "spend" ? currentPurchases(b) - currentPurchases(a) : 0) ||
    labelFor(a.card).localeCompare(labelFor(b.card)));
  return <section className="space-y-4" aria-labelledby="card-year-heading">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 id="card-year-heading" className="font-serif text-xl text-mist">Card year spend</h2>
        <p className="mt-1 max-w-xl text-xs leading-relaxed text-mist/65">
          See purchases and refunds for each card year. Totals use statement amounts where available and recorded transactions for the rest.
        </p>
      </div>
      {accounts.length > 1 && <label className="flex items-center gap-2 text-xs text-mist/70">Sort cards
        <select className={control} value={sort} onChange={e => {
          const next = e.target.value as Sort;
          setSort(next); rememberView(sortKey, next);
        }}>
          <option value="card">Card name</option>
          <option value="spend">Current year spend</option>
        </select>
      </label>}
    </header>
    {error && <div role="alert" className="rounded-xl border border-ruby/30 p-3 text-sm text-ruby">{error}
      <button type="button" onClick={() => void load()} className="ml-2 min-h-10 underline">Retry</button>
    </div>}
    {!data && !error && <p role="status" className="text-sm text-mist/65">Loading card years…</p>}
    {data && accounts.length === 0 && <p className="text-sm text-mist/65">Add a card in My cards to see its spending here.</p>}
    {data && !data.editsAvailable && <p className="text-xs text-amber">Saving card years is temporarily unavailable.</p>}
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      {accounts.map(account => <CardYearPanel key={account.card.id} account={account} editsAvailable={data?.editsAvailable === true} reload={load} />)}
    </div>
  </section>;
}

function CardYearPanel({ account, editsAvailable, reload }: {
  account: CardYearAccount; editsAvailable: boolean; reload: () => Promise<void>;
}) {
  const { card, years, last4s } = account;
  const [selected, setSelected] = useState("");
  const yearKey = `cardiq:card-year-period:v1:${card.id}`;
  useEffect(() => { setSelected(readView(yearKey) ?? ""); }, [yearKey]);
  const [editing, setEditing] = useState<"start" | "amount" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const row = years.find(year => year.start === selected) ?? years[0];
  const estimated = !card.anniversary_date;
  const purchases = row.override?.purchases_inr ?? row.purchases;
  const refunds = row.override?.refunds_inr ?? row.refunds;
  const hasAmounts = Boolean(row.override || row.statementEntries || row.otherEntries);
  const name = labelFor(card);

  async function save(patch: Record<string, unknown>) {
    setError(null); setNotice(null); setBusy(true);
    try {
      const res = await fetch("/api/cards/year-spend", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cardId: card.id, ...patch }),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error);
      if (patch.action === "start") { setSelected(""); rememberView(yearKey, ""); }
      setEditing(null);
      setNotice(patch.action === "reset" ? "Recorded spending restored." : "Saved.");
      await reload();
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Couldn't save. Please retry.");
    } finally { setBusy(false); }
  }

  function changeYearStart(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const month = String(fields.get("month")).padStart(2, "0");
    const day = String(fields.get("day")).padStart(2, "0");
    void save({ action: "start", anniversary: `2000-${month}-${day}` });
  }
  function changeAmounts(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void save({ action: "override", start: row.start, end: row.end, purchases: fields.get("purchases"), refunds: fields.get("refunds") });
  }

  return <article className="min-w-0 rounded-2xl border border-rim bg-surface p-4 shadow-card sm:p-5" aria-label={name}>
    <div className="flex min-w-0 items-center gap-3">
      <span className="card-thumb"><CardFace productKey={card.product_key} /></span>
      <div className="min-w-0 break-words">
        <h3 className="text-sm font-semibold text-mist">{name}</h3>
        <p className="text-xs text-mist/60">••{card.last4}{last4s.length > 1 ? " · includes previous card numbers" : ""}</p>
      </div>
    </div>
    <div className="my-4 flex flex-wrap items-center justify-between gap-2">
      <label className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-mist/65">Card year
        <select aria-label={`Card year for ${name}`} value={row.start} disabled={busy} className={`${control} max-w-full`}
          onChange={e => {
            setSelected(e.target.value); rememberView(yearKey, e.target.value);
            setEditing(null); setError(null); setNotice(null);
          }}>
          {years.map((year, index) => <option key={year.start} value={year.start}>
            {fmtDate(year.start)} – {fmtDate(year.end)}{index === 0 ? " (current)" : ""}
          </option>)}
        </select>
      </label>
      <span className="text-xs text-mist/60">{estimated ? "Calendar year · estimated dates" : "Saved anniversary dates"}</span>
    </div>
    <dl className="grid grid-cols-3 gap-2 rounded-xl border border-wire bg-raised/50 p-3 tabular-nums sm:gap-4">
      {[
        ["Purchases", purchases],
        ["Refunds", refunds],
        ["Net spend", (Math.round(purchases * 100) - Math.round(refunds * 100)) / 100],
      ].map(([text, value]) => <div key={text} className="min-w-0">
        <dt className="text-xs text-mist/65">{text}</dt>
        <dd className="mt-1 break-words text-sm font-semibold text-mist sm:text-base">{hasAmounts ? formatAmount(Number(value)) : "—"}</dd>
      </div>)}
    </dl>
    <div className="mt-3 space-y-1 text-xs leading-relaxed text-mist/65">
      {row.override && <p className="font-medium text-gold">Edited total</p>}
      <p>{row.statementEntries || row.otherEntries
        ? `${row.statementEntries} statement-backed · ${row.otherEntries} other recorded transactions`
        : "No priced transactions recorded for this year."}</p>
      {row.firstActivity && row.lastActivity && <p>Recorded activity {fmtDate(row.firstActivity)} – {fmtDate(row.lastActivity)}</p>}
      {row.unpricedEntries > 0 && <p>{row.unpricedEntries} {row.unpricedEntries === 1 ? "transaction needs" : "transactions need"} a rupee amount.</p>}
    </div>
    <div className="mt-3 flex flex-wrap gap-2">
      <button type="button" className={action} disabled={!editsAvailable || busy}
        aria-expanded={editing === "start"} onClick={() => { setEditing(editing === "start" ? null : "start"); setError(null); }}>Edit year start</button>
      <button type="button" className={action} disabled={!editsAvailable || busy}
        aria-expanded={editing === "amount"} onClick={() => { setEditing(editing === "amount" ? null : "amount"); setError(null); }}>Edit totals</button>
    </div>
    {editing === "start" && <form className="mt-3 space-y-2 border-t border-wire pt-3" onSubmit={changeYearStart}>
      <p className="text-xs text-mist/65">Choose the month and day your card year starts.</p>
      <div className="flex flex-wrap gap-2">
        <select aria-label="Start month" name="month" className={control} defaultValue={Number(card.anniversary_date?.slice(5, 7) ?? 1)}>
          {months.map((month, index) => <option key={month} value={index + 1}>{month}</option>)}
        </select>
        <select aria-label="Start day" name="day" className={control} defaultValue={Number(card.anniversary_date?.slice(8, 10) ?? 1)}>
          {Array.from({ length: 31 }, (_, index) => <option key={index} value={index + 1}>{index + 1}</option>)}
        </select>
        <button disabled={busy} className={action}>Save dates</button>
        {!estimated && <button type="button" disabled={busy} className={action}
          onClick={() => void save({ action: "start", anniversary: null })}>Use calendar year</button>}
      </div>
    </form>}
    {editing === "amount" && <form className="mt-3 space-y-2 border-t border-wire pt-3" onSubmit={changeAmounts}>
      <div className="grid grid-cols-2 gap-2">
        <label className="min-w-0 text-xs text-mist/65">Purchases (₹)
          <input name="purchases" inputMode="decimal" required className={`${control} mt-1 w-full`} defaultValue={purchases} />
        </label>
        <label className="min-w-0 text-xs text-mist/65">Refunds (₹)
          <input name="refunds" inputMode="decimal" required className={`${control} mt-1 w-full`} defaultValue={refunds} />
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        <button disabled={busy} className={action}>Save totals</button>
        {row.override && <button type="button" disabled={busy} className={action}
          onClick={() => void save({ action: "reset", start: row.start, end: row.end })}>Use recorded totals</button>}
      </div>
    </form>}
    {error && <p role="alert" className="mt-2 text-xs text-ruby">{error}</p>}
    {notice && <p role="status" className="mt-2 text-xs text-emerald">{notice}</p>}
  </article>;
}
