"use client";

import { useEffect, useState } from "react";
import { fmtDate, fmtNum } from "@/lib/format";
import { latestBalanceByCard, type LoyaltyRow } from "@/lib/perks";
import { cardLabel, type RedemptionsData } from "@/lib/redemptions-data";
import { expiryDays, validDay } from "@/lib/rewards/dates";
import {
  AXIS_BURGUNDY_REVISION, AXIS_TRANSFER_CUTOVER, AXIS_TRAVEL_EDGE_TERMS, transferSpecFor,
} from "@/lib/transfer-partners/cards";
import { fmtRatio } from "@/lib/transfer-partners/math";
import { PARTNER_GUIDES, PARTNER_GUIDES_CHECKED_ON, type PartnerGuide as Guide } from "@/lib/transfer-partners/partner-guides";
import { balanceOf, partnerAccounts, redemptionGap, type PartnerExpiry } from "@/lib/transfer-partners/partner-holdings";
import { PROGRAMS, type ProgramKey } from "@/lib/transfer-partners/programs";
import { matchesQuery } from "@/lib/transfer-partners/search";
import { Monogram } from "./transfer-ui";

const MAGNUS = "axis_magnus_burgundy";
const FILTERS = {
  all: "All partners", saved: "My accounts", airline: "Airlines", hotel: "Hotels",
  "Group A": "Magnus Group A", "Group B": "Magnus Group B",
} as const;
const SORTS = { picks: "Recommended", expiry: "Earliest recorded expiry", name: "Name A–Z" } as const;
const PREFS_KEY = "cardiq:partner-guide:v1";
const SCROLL_KEY = "cardiq:partner-guide:scroll";
type Preferences = {
  query: string;
  filter: keyof typeof FILTERS;
  sort: keyof typeof SORTS;
  open: ProgramKey | null;
};
const DEFAULT_PREFS: Preferences = { query: "", filter: "all", sort: "picks", open: null };
const GUIDE_KEYS = Object.keys(PARTNER_GUIDES) as ProgramKey[];
const GUIDE_DATE = fmtDate(PARTNER_GUIDES_CHECKED_ON);
const action = "inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold text-teal hover:bg-raised";
const guideSelect = "record-select h-11 w-full appearance-none !pr-7 !text-sm";

function validPreferences(value: unknown): Preferences {
  if (typeof value !== "object" || value === null) return DEFAULT_PREFS;
  const p = value as Partial<Preferences>;
  return {
    query: typeof p.query === "string" ? p.query.slice(0, 120) : "",
    filter: p.filter && Object.hasOwn(FILTERS, p.filter) ? p.filter : "all",
    sort: p.sort && Object.hasOwn(SORTS, p.sort) ? p.sort : "picks",
    open: p.open && Object.hasOwn(PROGRAMS, p.open) ? p.open : null,
  };
}

function accountDate(row: LoyaltyRow): string | null {
  const date = row.updated_at?.slice(0, 10);
  return date && validDay(date) ? date : null;
}

function recordedExpiry(row: LoyaltyRow): string | null {
  return row.points_expire_on && validDay(row.points_expire_on) ? row.points_expire_on : null;
}

function partnerBatch(rows: LoyaltyRow[], statement?: PartnerExpiry): PartnerExpiry | undefined {
  if (rows.length !== 1 || !statement) return undefined;
  const saved = rows[0];
  const date = accountDate(saved);
  if (saved.source !== "parsed" && date && date >= statement.asOf) return undefined;
  return statement;
}

function CardBalances({ data, beforeCutover, onTransfers }: {
  data: RedemptionsData | null; beforeCutover: boolean; onTransfers: () => void;
}) {
  const snapshots = latestBalanceByCard(data?.rewards ?? []);
  const cards = data?.cards ?? [];
  const magnus = cards.filter(card => card.product_key === MAGNUS);
  const displayed = (magnus.length ? magnus : cards).slice(0, 3);
  return (
    <section className="rounded-2xl border border-rim bg-gradient-to-br from-emerald/10 via-surface to-gold/10 p-4 sm:p-6">
      <div className="flex items-start justify-between flex-wrap gap-2">
        <div>
          <h2 className="font-serif text-xl font-semibold text-mist">
            {magnus.length ? "Magnus for Burgundy" : "Your card points"}
          </h2>
        </div>
        <button type="button" onClick={onTransfers} className={action}>Find a transfer →</button>
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {displayed.map(card => {
          const snap = snapshots.get(card.id);
          return (
            <div key={card.id} className="min-w-0 rounded-xl border border-rim bg-surface/80 p-3">
              <p className="text-sm font-medium text-mist">{cardLabel(card)} ··{card.last4}</p>
              <p className="mt-1 font-serif text-xl font-semibold tabular-nums text-teal">
                {snap ? `${fmtNum(snap.balance)} ${card.product_key === MAGNUS ? "EDGE points" : snap.program}` : "Balance unrecorded"}
              </p>
              {snap && <p className="mt-1 text-xs text-mist/75">Saved as of {fmtDate(snap.as_of)}
                {snap.points_expire_on ? ` · recorded expiry ${fmtDate(snap.points_expire_on)}` : ""}</p>}
            </div>
          );
        })}
      </div>
      {magnus.length > 0 && (
        <details className="mt-3 rounded-xl border border-rim bg-surface/75 p-3">
          <summary className="cursor-pointer text-sm font-semibold text-mist">
            {beforeCutover ? "31 December transfer decision" : "2027 transfer limits"}
          </summary>
          <div className="mt-2 space-y-2 text-sm leading-relaxed text-mist/85">
            <p>Group A falls from 2L EDGE per year to 1.5L at 5:2. Group B falls from 8L to 6L at 5:3. These are maximums per Axis customer ID. Check your remaining allowance and partner quote in Travel EDGE.</p>
            <p>{beforeCutover
              ? "Use existing Maharaja points first. Add more only if it gets you to an award you can book. In Group B, buy enough Postcard points for a stay or enough Miles & More miles for a specific flight."
              : "Use existing partner balances first. Reserve Group A room for a booking you can see and use Group B for a specific stay or flight."}</p>
            {beforeCutover && <p>Axis announced downtime for all of 1 January IST. A transfer already in progress can post later, so save the preview and reference.</p>}
            <p className="flex flex-wrap gap-x-4">
              <a href={AXIS_BURGUNDY_REVISION} target="_blank" rel="noreferrer" className="text-teal underline">Axis change notice</a>
              <a href={AXIS_TRAVEL_EDGE_TERMS} target="_blank" rel="noreferrer" className="text-teal underline">Travel EDGE terms</a>
            </p>
          </div>
        </details>
      )}
    </section>
  );
}

function GuideDetails({ guide, program, accounts, statement, onAccounts }: {
  guide: Guide; program: ProgramKey; accounts: LoyaltyRow[]; statement?: PartnerExpiry; onAccounts: () => void;
}) {
  const unit = PROGRAMS[program].unit;
  const accountNote = accounts.length === 1 ? accounts[0].notes?.trim() : null;
  const now = new Date();
  const hasPassedDate = accounts.some(row => {
    const date = recordedExpiry(row);
    return date !== null && (expiryDays(date, now) ?? 0) <= 0;
  });
  return (
    <div className="border-t border-rim px-4 py-4 sm:px-5">
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-3">
          <section>
            <h3 className="font-semibold text-mist">Best use</h3>
            <p className="mt-1 text-sm leading-relaxed text-mist/85">{guide.use}</p>
          </section>
          <section>
            <h3 className="font-semibold text-mist">Before you transfer</h3>
            <p className="mt-1 text-sm leading-relaxed text-mist/85">{guide.watch}</p>
          </section>
        </div>
        <section className="rounded-xl border border-rim bg-raised/65 p-3">
          <h3 className="font-semibold text-mist">Expiry · {guide.expiryType}</h3>
          <p className="mt-1 text-sm leading-relaxed text-mist/85">{guide.expiry}</p>
          {statement?.batches.length ? (
            <div className="mt-3 border-t border-rim pt-3">
              <p className="text-sm font-semibold text-mist">Statement batches · {fmtDate(statement.asOf)}</p>
              <ul className="mt-1 space-y-1 text-sm text-mist/85">
                {statement.batches.map(batch => <li key={batch.on}>{fmtNum(batch.amount)} {unit} · {fmtDate(batch.on)}</li>)}
              </ul>
              <p className="mt-1 text-xs text-mist/75">Amounts reported for those dates in that statement.</p>
            </div>
          ) : null}
          {accountNote && <div className="mt-3 border-t border-rim pt-3">
            <p className="text-sm font-semibold text-mist">Your account notes</p>
            <p className="mt-1 whitespace-pre-line break-words text-sm text-mist/85">{accountNote}</p>
          </div>}
          {accounts.length > 1 && <p className="mt-2 text-xs text-mist/75">Accounts are shown separately. Check expiry and award coverage in the account you’ll use.</p>}
          <button type="button" onClick={onAccounts} className={`${action} -ml-3 mt-1`}>
            {accounts.length ? "Manage accounts →" : "Add a balance or expiry →"}
          </button>
        </section>
      </div>
      {!!guide.examples?.length && <section className="mt-4">
        <h3 className="font-semibold text-mist">Redemptions to try</h3>
        <div className="mt-2 grid gap-2 md:grid-cols-2 xl:grid-cols-3">
          {guide.examples.map(example => {
            const gap = example.points && !hasPassedDate ? redemptionGap(example.points, accounts) : null;
            return (
              <article key={example.title} className="min-w-0 rounded-xl border border-rim bg-surface p-3">
                <h4 className="text-sm font-semibold text-mist">{example.title}</h4>
                {example.points && <p className="mt-1 text-lg font-bold tabular-nums text-teal">{fmtNum(example.points)} {unit}</p>}
                <p className="mt-1 text-sm leading-relaxed text-mist/80">{example.detail}</p>
                {gap !== null && <p className="mt-2 text-xs font-medium text-teal">
                  {gap ? `${fmtNum(gap)} ${unit} short on saved balance` : "Saved balance covers this points price"}
                </p>}
              </article>
            );
          })}
        </div>
      </section>}
      <div className="mt-4 flex flex-wrap items-center gap-x-4 text-xs text-mist/70">
        <span>Guide checked {GUIDE_DATE}</span>
        {guide.sources.map(link => <a key={link.url} href={link.url} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center text-teal underline">{link.label}</a>)}
      </div>
    </div>
  );
}

export default function PartnerGuide({ data, expiries, onAccounts, onTransfers }: {
  data: RedemptionsData | null; expiries: PartnerExpiry[]; onAccounts: () => void; onTransfers: () => void;
}) {
  const [prefs, setPrefs] = useState(DEFAULT_PREFS);
  useEffect(() => {
    try {
      const value = sessionStorage.getItem(PREFS_KEY);
      if (value) setPrefs(validPreferences(JSON.parse(value)));
    } catch { /* The guide works with default controls if storage is unavailable. */ }
  }, []);

  const hasBalances = data !== null;
  useEffect(() => {
    if (!hasBalances) return;
    let position = 0;
    try { position = Number(sessionStorage.getItem(SCROLL_KEY)); } catch { /* Scroll starts at the top without storage. */ }
    const restore = requestAnimationFrame(() => {
      if (Number.isFinite(position) && position > 0) window.scrollTo(0, position);
    });
    const remember = () => {
      try { sessionStorage.setItem(SCROLL_KEY, String(window.scrollY)); } catch { /* Scrolling still works. */ }
    };
    window.addEventListener("scrollend", remember);
    return () => {
      cancelAnimationFrame(restore);
      window.removeEventListener("scrollend", remember);
    };
  }, [hasBalances]);

  function update(next: Partial<Preferences>) {
    const value = { ...prefs, ...next };
    setPrefs(value);
    try { sessionStorage.setItem(PREFS_KEY, JSON.stringify(value)); } catch { /* Controls still work in memory. */ }
  }

  const now = new Date();
  const beforeCutover = now.getTime() < AXIS_TRANSFER_CUTOVER;
  const axis = new Map(transferSpecFor(MAGNUS, now)?.partners.map(partner => [partner.program, partner]));
  const accountMap = partnerAccounts(data?.loyalty ?? []);
  const firstPick = accountMap.get("air_india")?.some(row => (balanceOf(row) ?? 0) > 0) ? "air_india" : "postcard";
  const statements = new Map(expiries.map(statement => [statement.program, statement]));
  const catalogue = GUIDE_KEYS.map(program => {
    const accounts = accountMap.get(program) ?? [];
    const statement = partnerBatch(accounts, statements.get(program));
    const dates = [...accounts.map(recordedExpiry),
      ...(statement?.batches.map(batch => batch.on) ?? [])].filter((day): day is string => day !== null);
    return { program, accounts, statement, firstExpiry: dates.sort()[0] ?? null };
  });
  const rows = catalogue.filter(({ program, accounts }) => {
    const p = PROGRAMS[program];
    const filter = prefs.filter;
    if (filter === "saved" && !accounts.length) return false;
    if ((filter === "airline" || filter === "hotel") && p.kind !== filter) return false;
    if ((filter === "Group A" || filter === "Group B") && axis.get(program)?.group !== filter) return false;
    const guide = PARTNER_GUIDES[program]!;
    return !prefs.query.trim() || matchesQuery(`${p.name} ${p.aliases.join(" ")} ${guide.pitch} ${guide.use}`, prefs.query);
  });
  if (prefs.sort === "name") rows.sort((a, b) => PROGRAMS[a.program].name.localeCompare(PROGRAMS[b.program].name));
  if (prefs.sort === "expiry") rows.sort((a, b) => (a.firstExpiry ?? "9999").localeCompare(b.firstExpiry ?? "9999"));

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-rim bg-emerald/10 px-4 py-3 sm:px-5">
        <h2 className="font-serif text-xl font-semibold text-mist">
          {firstPick === "air_india" ? "Start with the Maharaja points you already have" : "Pick an experience before moving points"}
        </h2>
        <p className="mt-1 text-sm leading-relaxed text-mist/85">
          {firstPick === "air_india"
            ? "Search for an Air India award you can book. For a luxury stay, check Postcard’s eligible rooms before moving EDGE points."
            : "For a luxury stay, check Postcard’s eligible rooms. For business class, compare the actual seats and fees on Miles & More and Aeroplan."}
        </p>
        <button type="button" className={`${action} -ml-3`} onClick={() => {
          update({ query: "", filter: "all", open: firstPick });
          requestAnimationFrame(() => document.getElementById(`partner-${firstPick}`)?.scrollIntoView({ block: "start" }));
        }}>{firstPick === "air_india" ? "See Maharaja award examples →" : "See Postcard stays →"}</button>
      </section>
      <CardBalances data={data} beforeCutover={beforeCutover} onTransfers={onTransfers} />
      <section aria-label="Partner guides" className="space-y-3">
        <div className="grid grid-cols-2 gap-2 rounded-xl border border-rim bg-surface p-3 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
          <label className="col-span-2 flex min-w-0 flex-col gap-1 text-xs font-medium text-mist/75 sm:col-span-1">Search
            <input type="search" value={prefs.query} maxLength={120} placeholder="Partner, destination or experience"
              onChange={event => update({ query: event.target.value })} className="record-select min-h-11 min-w-0 !text-sm" />
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-mist/75">Show
            <span className="relative">
              <select value={prefs.filter} onChange={event => update({ filter: event.target.value as Preferences["filter"] })}
                className={guideSelect}>
                {Object.entries(FILTERS).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
              </select>
              <span aria-hidden="true" className="pointer-events-none absolute right-3 top-3.5 text-teal">▾</span>
            </span>
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-mist/75">Sort by
            <span className="relative">
              <select value={prefs.sort} onChange={event => update({ sort: event.target.value as Preferences["sort"] })}
                className={guideSelect}>
                {Object.entries(SORTS).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
              </select>
              <span aria-hidden="true" className="pointer-events-none absolute right-3 top-3.5 text-teal">▾</span>
            </span>
          </label>
        </div>
        {rows.length === 0 && (
          <div className="rounded-xl border border-rim bg-surface p-4 text-sm text-mist">
            <p>{prefs.filter === "saved" && !data ? "Saved accounts are unavailable." : "No partners match these choices."}</p>
            <button type="button" className={action} onClick={() => update({ filter: "all", query: "" })}>Show all partners</button>
          </div>
        )}
        {rows.map(({ program, accounts, statement, firstExpiry }) => {
          const p = PROGRAMS[program];
          const guide = PARTNER_GUIDES[program]!;
          const transfer = axis.get(program);
          const open = prefs.open === program;
          const days = firstExpiry ? expiryDays(firstExpiry, now) : null;
          const near = days !== null && days <= 60;
          return (
            <article key={program} id={`partner-${program}`}
              className={`scroll-mt-20 overflow-hidden rounded-2xl border bg-surface shadow-card ${open ? "border-teal/45" : "border-rim"}`}>
              <button type="button" onClick={() => update({ open: open ? null : program })}
                aria-expanded={open} aria-controls={open ? `guide-${program}` : undefined}
                className={`relative w-full p-4 pr-9 text-left hover:bg-raised sm:px-5 ${p.kind === "hotel" ? "bg-gold/5" : "bg-emerald/5"}`}>
                <span className="grid items-start gap-x-4 gap-y-2 md:grid-cols-[minmax(0,1fr)_minmax(12rem,0.60fr)_auto]">
                  <span className="flex min-w-0 items-start gap-3">
                    <Monogram program={program} />
                    <span className="min-w-0">
                      <span className="block text-base font-semibold text-mist">{p.name}</span>
                      <span className="block text-sm text-mist/80">{guide.pitch}</span>
                      {transfer && <span className="mt-1 block text-xs font-medium text-teal">Magnus {transfer.group} · {fmtRatio(transfer.ratio)}</span>}
                    </span>
                  </span>
                  <span className="space-y-1 md:justify-self-end md:text-right">
                    {accounts.length ? accounts.map(row => {
                      const balance = balanceOf(row);
                      const date = accountDate(row);
                      return <span key={row.id} className="block">
                        <span className="block text-sm font-semibold tabular-nums text-mist">{balance === null ? "Balance unrecorded" : `${fmtNum(balance)} ${p.unit}`}</span>
                        {date && <span className="block text-xs text-mist/70">{row.source === "parsed" ? "Programme report" : "Saved entry"} · {fmtDate(date)}</span>}
                      </span>;
                    }) : <span className="block text-sm text-mist/75">{data ? "No account saved" : "Balance unavailable"}</span>}
                    <span className={`block text-xs font-medium ${near ? "text-amber" : "text-mist/80"}`}>
                      {firstExpiry ? `Earliest recorded expiry ${fmtDate(firstExpiry)}` :
                        accounts.length ? "Personal expiry unrecorded" : `Expiry · ${guide.expiryType.toLowerCase()}`}
                    </span>
                  </span>
                  <span aria-hidden="true" className="absolute right-4 top-4 md:static md:ml-2 text-teal">{open ? "−" : "+"}</span>
                </span>
              </button>
              {open && <div id={`guide-${program}`}>
                <GuideDetails guide={guide} program={program} accounts={accounts} statement={statement} onAccounts={onAccounts} />
              </div>}
            </article>
          );
        })}
      </section>
    </div>
  );
}
