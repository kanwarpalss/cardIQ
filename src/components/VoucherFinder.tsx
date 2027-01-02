"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { fmtDate, fmtShortDay } from "@/lib/format";
import { istDay } from "@/lib/rewards/dates";
import { STOREFRONTS, storefrontOf, storefronts, type Storefront, type VoucherCatalogue } from "@/lib/voucher-finder/catalog";
import { compareVouchers, sortChoices, type Benefit, type BrandGroup, type ShopRow, type VoucherSort } from "@/lib/voucher-finder/comparison";
import { Alert } from "./HideAlert";
import { Arrow, PortalFold, PortalFolds, PortalSelect } from "./PortalBonusPanels";

const PAGE = 6;
const link = "inline-flex min-h-11 items-center gap-1 font-semibold text-teal underline-offset-2 hover:underline xl:min-h-6";
/** Every row and the header share these columns, so each fact lines up under its name. On a phone a row becomes a card. */
const columns = "xl:grid xl:grid-cols-[10.25rem_minmax(0,1fr)_1.25rem_minmax(0,1.5fr)_5.9rem_7.4rem_5.4rem_3.5rem_4.6rem] xl:gap-x-2.5 xl:px-3.5";
const userSettings = "cardiq:voucher-finder";
const scrollKey = `${userSettings}:scroll`;
type Settings = { query: string; store: string; sort: VoucherSort };

const MARKS: Record<Storefront, [string, string]> = {
  ishop: ["i", "bg-plum"], smartbuy: ["SG", "bg-sapphire"], woohoo: ["W", "bg-gold"], gyftr: ["G", "bg-amber"], smartbuyWoohoo: ["SW", "bg-teal"],
};

function restore(): Settings {
  const defaults: Settings = { query: "", store: "", sort: "rewards" };
  if (typeof window === "undefined") return defaults;
  try {
    const saved: Partial<Settings> = JSON.parse(window.sessionStorage.getItem(userSettings) ?? "{}");
    return { query: typeof saved.query === "string" ? saved.query : "", store: storefrontOf(saved.store ?? null) ?? "",
      sort: saved.sort && Object.hasOwn(sortChoices, saved.sort) ? saved.sort : "rewards" };
  } catch {
    return defaults;
  }
}

const plural = (n: number, noun: string) => `${n.toLocaleString("en-IN")} ${noun}${n === 1 ? "" : "s"}`;

function BenefitCell({ name, benefit, best, tint }: { name: string; benefit: Benefit; best: boolean; tint: [phone: string, laptop: string] }) {
  return <div className={`min-w-0 rounded-lg px-2.5 py-2 xl:rounded-none xl:bg-transparent xl:p-0 ${best ? tint[0] : "bg-ink"}`}>
    <dt className="text-xs font-semibold xl:sr-only">{name}</dt>
    <dd>
      <span className={benefit.rank > 0 ? `inline-block text-lg font-bold leading-snug xl:text-base ${best ? `${tint[1]} xl:-ml-2 xl:rounded-md xl:px-2` : ""}` : "text-sm"}>
        {benefit.value}</span>{best && <span className="sr-only"> (best here)</span>}
      {benefit.how && <span className="block break-words text-[0.8125rem] leading-snug">{benefit.how}</span>}
    </dd>
  </div>;
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return <div className="min-w-0 text-sm"><dt className="text-xs font-semibold xl:sr-only">{name}</dt><dd className="break-words">{children}</dd></div>;
}

const Note = ({ name, children }: { name: string; children: ReactNode }) => <div className={`grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 ${columns}`}>
  <dt className="font-semibold">{name}</dt><dd className="break-words xl:col-span-8">{children}</dd></div>;

const OpenLink = ({ url, what, className = "" }: { url: string; what: string; className?: string }) =>
  <a className={`${link} ${className}`} href={url} target="_blank" rel="noopener noreferrer">Open<span aria-hidden="true">↗</span><span className="sr-only"> {what}</span></a>;

function Shop({ shop: { facts, more }, group }: { shop: ShopRow; group: BrandGroup }) {
  const [open, setOpen] = useState(false);
  const panel = useId(), { row } = facts, store = STOREFRONTS[row.store].name, [initial, colour] = MARKS[row.store];
  const extra = more.length + facts.notes.length + (row.source ? 1 : 0);
  const best = (side: "rewards" | "money", top: number) => !facts.soldOut && facts[side].rank > 0 && facts[side].rank === top;
  return <li className="rounded-xl border border-rim bg-surface p-3 xl:rounded-none xl:border-0 xl:border-t xl:border-wire xl:p-0">
    <div className={`${columns} xl:items-center xl:py-3`}>
      <div className="flex items-center justify-between gap-2 xl:col-start-1 xl:row-span-2 xl:row-start-1">
        <div className="flex min-w-0 items-center gap-2.5">
          <span aria-hidden="true" className={`grid size-[1.875rem] shrink-0 place-items-center rounded-lg text-[0.8125rem] font-bold text-white ${colour}`}>{initial}</span>
          <div className="min-w-0">
            <h4 className="break-words text-[0.9375rem] font-bold leading-tight">{store}</h4>
            {facts.tags.length > 0 && <p className="mt-1 flex flex-wrap gap-1">{facts.tags.map(tag =>
              <span key={tag} className={`rounded-md px-1.5 py-0.5 text-xs font-semibold ${tag === "Sold out" ? "bg-ruby/15" : "bg-raised"}`}>{tag}</span>)}</p>}
          </div>
        </div>
        <OpenLink url={row.url} what={`${row.name} on ${store}`} className="xl:hidden" />
      </div>
      <dl className="mt-2 xl:contents">
        <div className="grid grid-cols-[minmax(0,1fr)_1.25rem_minmax(0,1fr)] items-stretch gap-1 xl:contents">
          <div className="grid xl:row-span-2"><BenefitCell name="Accelerated Rewards" benefit={facts.rewards} best={best("rewards", group.bestRewards)} tint={["bg-emerald/20", "xl:bg-emerald/20"]} /></div>
          <div className="grid place-items-center text-[0.8125rem] font-semibold xl:row-span-2">{facts.rewards.rank > 0 && facts.money.rank > 0 ? "or" : ""}</div>
          <div className="grid xl:row-span-2"><BenefitCell name="Money Off" benefit={facts.money} best={best("money", group.bestMoney)} tint={["bg-gold/20", "xl:bg-gold/20"]} /></div>
        </div>
        <div className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-2 min-[480px]:grid-cols-4 xl:contents">
          <div className="xl:row-span-2"><Fact name="Works">{facts.works}</Fact></div>
          <div className="xl:row-span-2"><Fact name="Amounts">{facts.amounts}</Fact></div>
          <div className="xl:row-span-2"><Fact name="Valid">{facts.valid}</Fact></div>
          <div className="xl:row-span-2"><Fact name="Checked">{facts.checkedAt ? fmtShortDay(istDay(new Date(facts.checkedAt))) : "Not yet"}</Fact></div>
        </div>
      </dl>
      <OpenLink url={row.url} what={`${row.name} on ${store}`} className={`hidden text-sm xl:col-start-9 xl:row-start-1 xl:inline-flex ${extra ? "" : "xl:row-span-2"}`} />
      {extra > 0 && <button type="button" aria-expanded={open} aria-controls={panel} onClick={() => setOpen(!open)} className={`${link} -mb-2 mt-1 text-sm xl:col-start-9 xl:row-start-2 xl:m-0`}>
        {more.length ? `${more.length} more` : "Details"}<span className="sr-only"> from {store}</span><Arrow className={open ? "rotate-180" : ""} /></button>}
    </div>
    {open && <div id={panel} className="mt-2 space-y-3 rounded-lg bg-ink p-3 text-sm xl:mt-0 xl:space-y-2 xl:rounded-none xl:border-t xl:border-wire xl:px-0 xl:py-2.5">
      {more.length > 0 && <ul className="divide-y divide-wire">{more.map(line =>
        <li key={line.id} className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 py-1.5 xl:py-1 ${columns}`}>
          <b>{line.value}</b>
          <span className="col-start-1 break-words xl:col-span-4 xl:col-start-2">{line.how}</span>
          <span className="col-start-1 xl:col-span-3 xl:col-start-6">{line.amounts}</span>
          <OpenLink url={line.url} what={`${line.value} ${line.how} on ${store}`} className="col-start-2 row-span-3 row-start-1 xl:col-start-9 xl:row-span-1" />
        </li>)}</ul>}
      {(facts.notes.length > 0 || row.source) && <dl className="space-y-1.5">
        {facts.notes.map(note => <Note key={note.label} name={note.label}>{note.text}</Note>)}
        {row.source && <Note name="Source"><a className="text-teal underline underline-offset-2" href={row.source} target="_blank" rel="noopener noreferrer">ICICI’s iShop page</a></Note>}
      </dl>}
    </div>}
  </li>;
}

function Results({ groups, found, query }: { groups: BrandGroup[]; found: number; query: string }) {
  const single = groups.length === 1 ? groups[0] : undefined;
  return <>
    <h2 aria-live="polite" className="flex flex-wrap items-baseline gap-x-2.5 font-serif text-2xl font-bold">{single ? single.brand : `“${query}”`}
      <span className="font-sans text-sm font-medium">{single ? plural(single.shops.length, "shop") : plural(found, "voucher")}</span></h2>
    <div className="xl:overflow-hidden xl:rounded-xl xl:border xl:border-rim xl:bg-surface">
      <div aria-hidden="true" className={`hidden items-end bg-raised py-2.5 text-[0.8125rem] font-semibold leading-tight ${columns}`}>
        <span>Shop</span><span>Accelerated Rewards</span><span className="text-center">or</span><span>Money Off</span><span>Works</span><span>Amounts</span><span>Valid</span><span>Checked</span><span />
      </div>
      <div className="space-y-5 xl:space-y-0">{groups.map(group => <section key={group.id} aria-label={group.brand}>
        {!single && <h3 className="mb-2 flex items-baseline gap-2 font-serif text-lg font-bold xl:mb-0 xl:border-t xl:border-rim xl:bg-sage xl:px-3.5 xl:py-2">{group.brand}
          <span className="font-sans text-sm font-medium">{plural(group.shops.length, "shop")}</span></h3>}
        <ul className="space-y-2 xl:space-y-0">{group.shops.map(shop => <Shop key={`${shop.facts.row.store}/${shop.facts.row.id}`} shop={shop} group={group} />)}</ul>
      </section>)}</div>
    </div>
  </>;
}

function Coverage({ catalogue, stores }: { catalogue: VoucherCatalogue; stores: readonly Storefront[] }) {
  return <PortalFolds><PortalFold title="Where these come from">
    <ul className="divide-y divide-wire">{stores.map(store => {
      const entry = catalogue.stores[store], partial = store === "ishop" && !entry?.rows.some(row => row.evidence === "catalogue");
      return <li key={store} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 py-1 sm:grid-cols-[11rem_8rem_minmax(0,1fr)]">
        <a className="font-semibold text-teal underline underline-offset-2" href={STOREFRONTS[store].url} target="_blank" rel="noopener noreferrer">{STOREFRONTS[store].name}</a>
        <span>{entry ? plural(entry.rows.length, "voucher") : "None yet"}</span>
        <span className="col-span-full sm:col-span-1">{[entry?.checkedAt ? `List checked ${fmtDate(istDay(new Date(entry.checkedAt)))}` : "List not checked", partial && "part of the list only",
          entry?.historyUnavailable && "your past purchases couldn’t be loaded"].filter(Boolean).join(" · ")}</span>
        {entry?.error && <p className="col-span-full">{entry.error}</p>}
      </li>;
    })}</ul>
  </PortalFold></PortalFolds>;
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

  const query = settings.query.trim(), store = storefrontOf(settings.store), stores = store ? [store] : storefronts;
  const groups = catalogue && query ? compareVouchers(catalogue, query, store, settings.sort, now) : [];
  const total = stores.reduce((count, source) => count + (catalogue?.stores[source]?.rows.length ?? 0), 0);
  const trouble = stores.some(source => Boolean(catalogue?.stores[source]?.checkedAt && catalogue.stores[source]?.error));

  return <section aria-label="Find vouchers" className="space-y-4">
    <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
      <input value={settings.query} onChange={event => change({ query: event.target.value })} maxLength={120} type="search" aria-label="Search brand" placeholder="Search a brand, like Flipkart"
        className="h-11 w-full min-w-0 rounded-lg border border-rim bg-surface px-3 text-sm text-mist sm:col-span-2 xl:col-span-1" />
      <PortalSelect aria-label="Shop" value={settings.store} onChange={event => change({ store: event.target.value })}>
        <option value="">All shops</option>
        {storefronts.map(source => <option key={source} value={source}>{STOREFRONTS[source].name}</option>)}
      </PortalSelect>
      <PortalSelect aria-label="Sort by" value={settings.sort} onChange={event => change({ sort: event.target.value as VoucherSort })}>
        {Object.entries(sortChoices).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </PortalSelect>
    </div>
    {error && <Alert id="voucher-finder-load" what="voucher catalogue error" quiet={<p>Voucher listings couldn’t be loaded.</p>} className="rounded-lg border border-rim p-3">
      {error} <button type="button" className="min-h-11 px-2 font-semibold text-teal" onClick={() => { setError(""); setReload(reload + 1); }}>Try again</button>
    </Alert>}
    {!catalogue && !error && <p role="status">Loading saved vouchers…</p>}
    {catalogue && <>
      {trouble && <Alert id="voucher-finder-source" what="voucher storefront refresh" quiet={<p className="text-sm">Some shop checks are pending.</p>} className="rounded-lg border border-rim p-3 text-sm">Some shops couldn’t be checked last time. Each row shows the day it was last read.</Alert>}
      {!query && <p>Search a brand to compare {plural(total, "voucher")} {store ? `at ${STOREFRONTS[store].name}` : `across ${storefronts.length} shops`}.</p>}
      {query && !groups.length && <p className="rounded-xl border border-rim bg-surface px-3 py-3.5">No voucher found for “{query}”{store ? ` at ${STOREFRONTS[store].name}` : ""}. Try part of the name.
        {store && <> <button type="button" className={link} onClick={() => change({ store: "" })}>Search all shops</button></>}</p>}
      {groups.length > 0 && <Results groups={groups.slice(0, limit)} found={groups.length} query={query} />}
      {groups.length > limit && <button type="button" className="min-h-11 rounded-lg border border-rim bg-surface px-3.5 py-2 font-semibold text-teal" onClick={() => setLimit(groups.length)}>Show {plural(groups.length - limit, "more voucher")}</button>}
      <Coverage catalogue={catalogue} stores={stores} />
    </>}
  </section>;
}
