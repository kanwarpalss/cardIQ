"use client";

import { useEffect, useState, type ComponentProps } from "react";
import { fmtDate, fmtRupees } from "@/lib/format";
import { istDay } from "@/lib/rewards/dates";
import { findVouchers, sortChoices, STOREFRONTS, storefrontOf, storefronts, type VoucherCatalogue, type VoucherListing, type VoucherSort } from "@/lib/voucher-finder/catalog";
import { activeVoucherOffers, ishopCash, voucherRewards } from "@/lib/voucher-finder/comparison";
import { Alert } from "./HideAlert";

const PAGE = 24;
const field = "min-h-11 w-full min-w-0 rounded-lg border border-rim bg-ink px-3 py-2 text-sm text-mist";
const userSettings = "cardiq:voucher-finder";
const scrollKey = `${userSettings}:scroll`;
type Settings = { query: string; store: string; sort: VoucherSort };

function restore(): Settings {
  const defaults: Settings = { query: "", store: "", sort: "store" };
  if (typeof window === "undefined") return defaults;
  try {
    const saved: Partial<Settings> = JSON.parse(window.sessionStorage.getItem(userSettings) ?? "{}");
    return { query: typeof saved.query === "string" ? saved.query : "", store: storefrontOf(saved.store ?? null) ?? "",
      sort: saved.sort && Object.hasOwn(sortChoices, saved.sort) ? saved.sort : "store" };
  } catch {
    return defaults;
  }
}

const checked = (value?: string) => value ? fmtDate(istDay(new Date(value))) : "";

function FinderSelect({ label, id, children, ...props }: ComponentProps<"select"> & { label: string; id: string }) {
  return <div className="min-w-0 space-y-1 text-sm font-semibold">
    <label className="block" htmlFor={id}>{label}</label>
    <div className="relative">
      <select {...props} id={id} className={`${field} h-11 appearance-none pr-9`}>{children}</select>
      <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-3 grid place-items-center">⌄</span>
    </div>
  </div>;
}

function VoucherResult({ row, listedAt, now }: { row: VoucherListing; listedAt?: string; now: number }) {
  const details = row.details;
  const range = details?.range;
  const amounts = details?.amounts ?? [];
  const checkedAt = details?.checkedAt;
  const stock = amounts.some(amount => amount.stock);
  const offers = activeVoucherOffers(row, now);
  const rewards = voucherRewards(row, istDay(new Date(now)));
  const cash = ishopCash(row);
  const detailLines = [
    details?.validity ? `Validity ${details.validity}` : undefined, details?.redemption, details?.restrictions].filter(Boolean);
  return <li className="grid gap-2 rounded-xl border border-rim bg-surface p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)_auto] sm:gap-4 sm:p-4">
    <div className="min-w-0">
      <h3 className="break-words font-semibold text-mist">{row.name}</h3>
      <p className="mt-1 text-sm font-medium text-teal">{STOREFRONTS[row.store].name}</p>
      <p className="mt-1 text-xs text-mist">{row.evidence === "purchase history" ? `Seen in your receipts · ${row.unlisted ? "Not on iShop’s list now" : "Stock unchecked"}` :
        row.evidence === "bank terms" ? "Bank-published listing · Stock unchecked" :
        checkedAt && stock ? `Stock checked ${checked(checkedAt)}` : row.evidence === "index" ? "Product link found · Stock unchecked" : "Listed · Stock unchecked"}</p>
      {row.previouslyBoughtAt && <p className="mt-1 text-xs">Last bought {checked(row.previouslyBoughtAt)}</p>}
    </div>
    <div className="min-w-0 space-y-1 text-sm text-mist">
      {range && <p className="font-medium">{fmtRupees(range.min)}–{fmtRupees(range.max)} voucher value</p>}
      {amounts.length > 0 && <ul className="flex flex-wrap gap-x-3 gap-y-1" aria-label="Voucher amounts">
        {amounts.slice().sort((a, b) => a.value - b.value).map((amount, index) => <li key={`${amount.value}-${index}`}>
          {fmtRupees(amount.value)}{amount.stock === "sold out" ? " · sold out when checked" : ""}
        </li>)}
      </ul>}
      <div className="rounded-lg bg-ink px-3 py-2">
        <p className="font-semibold">Upfront offers and fees</p>
        {offers.length > 0 ? <ul className="space-y-1.5">{offers.map((offer, index) => {
          const type = offer.kind === "upfront" ? "Upfront discount" : offer.kind === "cashback" ? "Cashback later" : "Advertised offer";
          return <li key={index} className="break-words">
            <span className="font-medium">{type} · {offer.label}</span>
            {offer.checkout === "instadeal" && <span> · Insta Deals</span>}
            {offer.checkout === "accelerated" && <span> · Accelerated Rewards</span>}
            {!!offer.amounts?.length && <span> · {offer.amounts.slice().sort((a, b) => a - b).map(fmtRupees).join(", ")} vouchers</span>}
            {offer.terms && <span className="block">{offer.terms}</span>}
          </li>;
        })}</ul> : details?.offer ? <p className="break-words">{details.offer}</p> :
          <p>{checkedAt ? "No upfront discount published on this product page" : "Upfront discount unchecked"}</p>}
        {details?.fee && <p className="font-medium">Processing fee · {details.fee}</p>}
      </div>
      <div className="rounded-lg bg-sage px-3 py-2">
        <p className="font-semibold">Card rewards</p>
        <ul>{rewards.map(reward => <li key={reward}>{reward}</li>)}</ul>
        {!!details?.acceleratedAmounts?.length && details.acceleratedAmounts.length !== amounts.filter(amount => amount.stock === "available").length &&
          <p>Accelerated amounts checked · {details.acceleratedAmounts.slice().sort((a, b) => a - b).map(fmtRupees).join(", ")}</p>}
      </div>
      {cash.length > 0 && <div className="rounded-lg bg-sage px-3 py-2">
        <p className="font-semibold">Or pay by ICICI Net Banking</p>
        <ul>{cash.map(line => <li key={line}>{line}</li>)}</ul>
        <p>Replaces card points. iCash is spent on iShop.</p>
      </div>}
      {details?.monthlyLimit && <p>{fmtRupees(details.monthlyLimit)} monthly voucher limit{row.store === "ishop" && " in ICICI’s FAQ"}
        {row.store === "ishop" && amounts.some(amount => amount.value > details.monthlyLimit!) && " · iShop sells bigger vouchers, so confirm at checkout"}</p>}
      {detailLines.length > 0 && <details>
        <summary className="min-h-11 py-2 font-medium text-teal">Voucher terms</summary>
        <ul className="space-y-1">{detailLines.map(line => <li key={line} className="break-words">{line}</li>)}</ul>
      </details>}
      {checkedAt && !stock && <p className="text-xs">Product page checked {checked(checkedAt)}</p>}
      {!checkedAt && listedAt && row.evidence !== "purchase history" && <p className="text-xs">{row.evidence === "bank terms" ? "Bank source" : "Storefront"} checked {checked(listedAt)}</p>}
    </div>
    <div className="flex flex-wrap gap-x-3 sm:flex-col">
      <a className="inline-flex min-h-11 items-center font-medium text-teal underline underline-offset-2" href={row.url} target="_blank" rel="noopener noreferrer">
        {row.store === "ishop" ? "Open iShop" : "View voucher"}<span className="sr-only"> for {row.name} on {STOREFRONTS[row.store].name}</span>
      </a>
      {row.source && <a className="inline-flex min-h-11 items-center text-sm text-teal underline underline-offset-2" href={row.source} target="_blank" rel="noopener noreferrer">Bank source</a>}
    </div>
  </li>;
}

export default function VoucherFinder() {
  const [settings, setSettings] = useState(restore);
  const [catalogue, setCatalogue] = useState<VoucherCatalogue>();
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [limit, setLimit] = useState(PAGE);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const clock = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(clock);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/vouchers/catalogue", { signal: controller.signal }).then(async response => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error);
      setCatalogue(body as VoucherCatalogue);
    }).catch(() => {
      if (!controller.signal.aborted) setError("Couldn’t load the saved voucher catalogue.");
    });
    return () => controller.abort();
  }, [reload]);

  useEffect(() => {
    if (!catalogue) return;
    let saved = 0;
    try { saved = Number(window.sessionStorage.getItem(scrollKey)) || 0; }
    catch { return; }
    const frame = window.requestAnimationFrame(() => { if (saved > 0) window.scrollTo(0, saved); });
    const remember = () => {
      try { window.sessionStorage.setItem(scrollKey, String(window.scrollY)); }
      catch { /* The finder stays usable without browser storage. */ }
    };
    window.addEventListener("scroll", remember, { passive: true });
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", remember);
    };
  }, [catalogue]);

  function change(next: Partial<Settings>) {
    const updated = { ...settings, ...next };
    setSettings(updated);
    setLimit(PAGE);
    try { window.sessionStorage.setItem(userSettings, JSON.stringify(updated)); }
    catch { /* Search still works when this browser disallows session storage. */ }
  }

  const query = settings.query.trim(), store = storefrontOf(settings.store);
  const results = catalogue && query ? findVouchers(catalogue, query, store, settings.sort) : [];
  const stores = store ? [store] : storefronts;
  const total = stores.reduce((count, source) => count + (catalogue?.stores[source]?.rows.length ?? 0), 0);
  const ishopListed = catalogue?.stores.ishop?.rows.filter(row => row.evidence === "catalogue").length ?? 0;
  const trouble = stores.some(source => Boolean(catalogue?.stores[source]?.checkedAt && catalogue.stores[source]?.error));

  return <section aria-label="Find vouchers" className="space-y-4">
    <div className="grid gap-3 rounded-2xl border border-rim bg-sage p-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
      <label className="min-w-0 space-y-1 text-sm font-semibold"><span>Search brand</span>
        <input value={settings.query} onChange={event => change({ query: event.target.value })} maxLength={120} type="search" className={field} placeholder="Try Flipkart or Swiggy" />
      </label>
      <FinderSelect label="Storefront" id="voucher-finder-store" value={settings.store} onChange={event => change({ store: event.target.value })}>
        <option value="">All storefronts</option>
        {storefronts.map(source => <option key={source} value={source}>{STOREFRONTS[source].name}</option>)}
      </FinderSelect>
      <FinderSelect label="Sort by" id="voucher-finder-sort" value={settings.sort} onChange={event => change({ sort: event.target.value as VoucherSort })}>
        {Object.entries(sortChoices).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </FinderSelect>
    </div>
    {error && <Alert id="voucher-finder-load" what="voucher catalogue error" quiet={<p>Voucher listings couldn’t be loaded.</p>} className="rounded-lg border border-rim p-3">
      {error} <button type="button" className="min-h-11 px-2 font-semibold text-teal" onClick={() => { setError(""); setReload(reload + 1); }}>Try again</button>
    </Alert>}
    {!catalogue && !error && <p role="status">Loading saved vouchers…</p>}
    {catalogue && <>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-2">
        <p aria-live="polite" className="font-semibold">{query ? `${results.length} ${results.length === 1 ? "listing" : "listings"} for “${query}”` : `${total.toLocaleString("en-IN")} saved listings`}</p>
        <details className="text-sm text-mist">
          <summary className="min-h-11 py-2 font-medium text-teal">Storefront coverage</summary>
          <ul className="space-y-2 pb-2">{stores.map(source => {
            const entry = catalogue.stores[source];
            return <li key={source}>
              <a className="font-medium text-teal underline underline-offset-2" href={STOREFRONTS[source].url} target="_blank" rel="noopener noreferrer">{STOREFRONTS[source].name}</a>
              {entry?.checkedAt ? ` · ${source === "ishop" && ishopListed ? `${ishopListed} listings` : `${entry.rows.length} ${source === "ishop" ? "bank listings and purchase history" : "listings"}`} · ${checked(entry.checkedAt)}` : " · Catalogue unchecked"}
              {source === "ishop" && !ishopListed && " · Partial coverage, stock unchecked"}
              {entry?.historyUnavailable && <p>iShop purchase history couldn’t be loaded.</p>}
              {entry?.error && <p>{entry.error}</p>}
            </li>;
          })}</ul>
        </details>
      </div>
      {query && stores.includes("ishop") && !ishopListed && <p className="text-sm">iShop coverage is partial. Results come from ICICI’s published offers and your purchase history.</p>}
      {trouble && <Alert id="voucher-finder-source" what="voucher storefront refresh" quiet={<p className="text-sm">Some storefront checks are pending.</p>} className="rounded-lg border border-rim p-3 text-sm">Some checks couldn’t finish. Saved offers retain their original dates.</Alert>}
      {query && !results.length && <p className="rounded-xl border border-rim bg-surface p-4 text-sm">No saved listings match. Open Storefront coverage to see which catalogues cardIQ could check.</p>}
      {results.length > 0 && <ul className="space-y-2" aria-label="Voucher results">{results.slice(0, limit).map(row =>
        <VoucherResult key={`${row.store}/${row.id}`} row={row} listedAt={catalogue.stores[row.store]?.checkedAt} now={now} />)}</ul>}
      {results.length > limit && <button type="button" className="min-h-11 rounded-lg border border-rim px-3 py-2 font-medium text-teal" onClick={() => setLimit(limit + PAGE)}>Show more vouchers</button>}
    </>}
  </section>;
}
