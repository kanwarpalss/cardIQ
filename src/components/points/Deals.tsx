"use client";

// Deals: the Axis rate change while it is still ahead, then every points sale
// and transfer bonus running now. The daily job stores only what each source
// said; what an offer means for him is worked out here from his own cards.

import { useId, useMemo, useState } from "react";
import MissingTableNotice from "@/components/MissingTableNotice";
import { fmtDate, fmtNum } from "@/lib/format";
import { offerLine, timeLeft } from "@/lib/deals/display";
import { runHealth } from "@/lib/deals/health";
import type { DealsData } from "@/lib/deals/load";
import { BANK_NAMES, buildManualDeal, EMPTY_MANUAL_DEAL, isManualOnly, type ManualDealInput, type ManualDealRow } from "@/lib/deals/manual";
import { bankOfIssuer } from "@/lib/deals/prefilter";
import type { DealGrade, ScoreCard } from "@/lib/deals/score";
import type { BankKey, DealSource, StoredDeal } from "@/lib/deals/types";
import { lowerFirst, progName, progUnit } from "@/lib/points/labels";
import { forYou, rateChangeCost, sortOffers, type Offer } from "@/lib/points/offers";
import { oneOf, useRemembered } from "@/lib/points/remembered";
import type { MapCard } from "@/lib/points/wallet";
import { istDay } from "@/lib/rewards/dates";
import { AXIS_BURGUNDY_REVISION, AXIS_TRAVEL_EDGE_TERMS } from "@/lib/transfer-partners/cards";
import { RANK_AT } from "@/lib/transfer-partners/math";
import type { ProgramKey } from "@/lib/transfer-partners/programs";
import { Chevron, Filter, Prog, ProgramOptions, Seg, Sheet, Sort, useMore, Warn } from "./ui";

type SortKey = "soon" | "big";
const GRADE: Partial<Record<DealGrade, string>> = {
  new_high: "Best yet", matches_best: "Matches the best", above_usual: "Better than usual", below_usual: "Weaker than usual",
};

export type DealsProps = {
  deals: DealsData;
  cards: MapCard[];
  scoreCards: ScoreCard[];
  held: Partial<Record<ProgramKey, number>>;
  now: Date;
  /** The new Axis rates are announced but haven't started. */
  rateChange: boolean;
  onSave: (row: ManualDealRow) => Promise<string | null>;
  onDelete: (d: StoredDeal) => Promise<string | null>;
  onMap: () => void;
};

export default function Deals({ deals, cards, scoreCards, held, now, rateChange, onSave, onDelete, onMap }: DealsProps) {
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useRemembered<SortKey>("sort-deals", "soon", oneOf("soon", "big"));
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sorted = useMemo(() => sortOffers(deals.deals, scoreCards, now.getTime()), [deals.deals, scoreCards, now]);

  const kindOf = (o: Offer) => (o.d.kind === "buy_points" ? "sale" : "bonus");
  const kinds = new Set(sorted.live.map(kindOf));
  const picked = kinds.size > 1 ? filter : "all";
  const list = sorted.live.filter((o) => picked === "all" || kindOf(o) === picked).sort((x, y) => (sort === "big"
    ? (y.a.multiplier ?? 0) - (x.a.multiplier ?? 0)
    : (x.a.daysLeft ?? 9999) - (y.a.daysLeft ?? 9999)));
  const { shown, hidden, showAll } = useMore(list, 10, `${picked}${sort}`);
  const health = runHealth(deals.runs, now.getTime());

  const remove = async (d: StoredDeal) => {
    if (!window.confirm(`Delete “${d.headline}”? This only removes the deal you added.`)) return;
    setError(await onDelete(d));
  };
  const rowsOf = (offers: Offer[]) => offers.map((o) => (
    <OfferRow key={o.d.id} o={o} cards={cards} held={held[o.d.program]} open={open === o.d.id}
      onToggle={() => setOpen(open === o.d.id ? null : o.d.id)} onDelete={remove} />
  ));

  return <>
    {rateChange && <RateChange cards={cards} onMap={onMap} />}
    {deals.tableMissing ? <MissingTableNotice feature="Deals" migration="024_deals.sql" /> : deals.error && !deals.deals.length ? null /* the page says it failed; "no offers" would be a guess */ : <>
      <div className="tools">
        <h2>Offers running now</h2>
        {kinds.size > 1 && <Filter label="Kind of offer" value={picked} onChange={setFilter} options={[
          { key: "all", label: "All" }, { key: "bonus", label: "Transfer bonuses" }, { key: "sale", label: "Points on sale" }]} />}
        {list.length > 1 && <Sort<SortKey> value={sort} onChange={setSort} options={[["soon", "Ending soonest"], ["big", "Biggest bonus"]]} />}
        <button type="button" className="btn q s" onClick={() => setAdding(true)}>Add a deal</button>
      </div>
      {error && <Warn action="Dismiss" onAction={() => setError(null)}>{error}</Warn>}
      {health.level !== "ok" && <Warn hide="deals-health">{health.text}</Warn>}
      {list.length ? <div className="panel rows">
        <div className="hd deal"><span>Programme</span><span>Offer</span><span>For you</span><span className="num">Ends</span><span /></div>
        {rowsOf(shown)}
        {hidden > 0 && <button type="button" className="row show-more" onClick={showAll}><span className="link">Show {hidden} more</span></button>}
      </div> : <div className="panel empty"><h2>No offers you can use right now</h2><p className="soft">New ones appear after the daily check, or add one you’ve spotted.</p></div>}
      {health.level === "ok" && <p className="note" title={deals.runs.find((r) => r.ok)?.summary}>From your inbox and points blogs. {health.text}.</p>}
      <Folded title="Not for your cards" count={sorted.other.length}>{rowsOf(sorted.other)}</Folded>
      <Folded title="Ended in the last 60 days" count={sorted.ended.length}>{rowsOf(sorted.ended)}</Folded>
      {adding && <Sheet label="Add a deal" onClose={() => setAdding(false)}>
        <AddDeal scoreCards={scoreCards} onSave={async (row) => {
          const failed = await onSave(row);
          if (!failed) setAdding(false);
          return failed;
        }} />
      </Sheet>}
    </>}
  </>;
}

const Folded = ({ title, count, children }: { title: string; count: number; children: React.ReactNode }) => (count ? (
  <details className="panel fold rows"><summary><span>{title}</span><span className="soft sm">{count}</span><Chevron /></summary>{children}</details>
) : null);

// ── The January change ──────────────────────────────────────────────────────

export function RateChange({ cards, onMap }: { cards: MapCard[]; onMap: () => void }) {
  const cost = rateChangeCost(cards);
  if (!cost) return null;
  return (
    <section className="panel best first" aria-label="Magnus rate change">
      <div className="t">
        <div>
          <span className="alert">Ends 31 December</span>
          <h2>Magnus transfers cost up to twice as much from 1 January</h2>
          <p className="soft">Only move points now if you have a trip in mind. Transfers can’t be undone.</p>
        </div>
        <div className="fig">
          <div><strong>{fmtNum(cost.now)}</strong><span>{cost.unit} for {fmtNum(cost.units)} {progName(cost.program)}, now</span></div>
          <div><strong>{fmtNum(cost.later)}</strong><span>from 1 January</span></div>
        </div>
      </div>
      <details><summary><span className="link">What changes, and the limits</span></summary>
        <div className="more">
          <ul>
            <li>Group A, which holds most airlines, Accor and Wyndham: 5:4 becomes 5:2, and the yearly limit drops from 2,00,000 to 1,50,000 EDGE.</li>
            <li>Group B, which holds Miles & More, Hilton, IHG, Radisson, Orchid and Postcard: 5:4 becomes 5:3, and the yearly limit drops from 8,00,000 to 6,00,000 EDGE.</li>
            <li>Limits count per Axis customer, so two Magnus cards share one.</li>
          </ul>
          <ul>
            <li>Axis has announced that transfers are down for all of 1 January.</li>
            <li>A transfer already on its way can land later, so keep the reference number.</li>
            <li>Travel EDGE shows how much of your limit is left before you confirm.</li>
            <li><a className="link" href={AXIS_BURGUNDY_REVISION} target="_blank" rel="noopener noreferrer">Axis’s notice</a>, <a className="link" href={AXIS_TRAVEL_EDGE_TERMS} target="_blank" rel="noopener noreferrer">Travel EDGE terms</a></li>
          </ul>
        </div>
        <button type="button" className="link" onClick={onMap}>Compare every partner on the Transfer map</button>
      </details>
    </section>
  );
}

// ── One offer ───────────────────────────────────────────────────────────────

const endsText = (o: Offer) => (o.d.ends_on ? fmtDate(o.d.ends_on) : o.a.status === "ended" ? "Probably over" : "Not stated");

function OfferRow({ o, cards, held, open, onToggle, onDelete }: {
  o: Offer; cards: MapCard[]; held?: number; open: boolean; onToggle: () => void; onDelete: (d: StoredDeal) => void;
}) {
  const id = useId();
  const time = timeLeft(o.a, o.d);
  return <>
    <button type="button" className="row deal" aria-expanded={open} aria-controls={id} onClick={onToggle}>
      <span className="path"><Prog program={o.d.program} /></span>
      <span>{offerLine(o.d)}</span>
      <span className="soft">{forYou(o.d, o.a, cards)}</span>
      <b className={`num ${time.urgent ? "alert" : ""}`}><span className="only">{o.d.ends_on ? "Ends " : ""}</span>{endsText(o)}</b>
      <Chevron />
    </button>
    <div id={id} hidden={!open}>{open && <OfferDetails o={o} held={held} onDelete={onDelete} />}</div>
  </>;
}

const sourceOf = (s: DealSource): { href: string | null; text: string } => {
  const when = fmtDate(istDay(new Date(s.seen_at)));
  if (s.kind === "manual") return { href: s.url, text: `Added by you, ${when}` };
  if (s.kind === "blog") return { href: s.url, text: `${s.origin}, ${when}` };
  const sender = s.origin.replace(/\s*<?[^\s<>]+@[^\s<>]+>?\s*$/, "").trim() || s.origin;
  return { href: `https://mail.google.com/mail/u/0/#all/${s.item_id}`, text: `Email from ${sender}, ${when}` };
};

export function OfferDetails({ o: { d, a, also }, held, onDelete }: { o: Offer; held?: number; onDelete: (d: StoredDeal) => void }) {
  const mine = isManualOnly(d), unit = progUnit(d.program);
  const time = timeLeft(a, d);
  const last = d.sources[d.sources.length - 1];
  const source = last && sourceOf(last);
  const know = [
    a.status === "no_end_date" ? "No end date was given, so check it before you act." : `${time.text}.`,
    ...(a.reach === "buy" ? [] : [`${a.reachNote}.`]),
    ...a.routes.map((r) => (r.normal != null
      ? `${r.card}: ${fmtNum(RANK_AT)} points become ${fmtNum(r.normal)} ${unit}${r.boosted != null ? ` normally, ${fmtNum(r.boosted)} with the ${d.bonus_pct}% bonus` : ""}.`
      : `${r.card}: move to ${progName(r.via)} first, then on to ${progName(d.program)}.`)),
    ...(a.gradeNote ? [`${a.grade && GRADE[a.grade] ? `${GRADE[a.grade]}. ` : ""}${a.gradeNote}.`] : []),
    ...(held != null ? [`You have ${fmtNum(held)} ${unit}.`] : []),
  ];
  const careful = [
    d.targeted && "It was sent to you personally, so another account may see a different figure.",
    d.sources.length > 0 && d.sources.every((s) => s.kind === "blog") && "It’s from a blog and hasn’t reached your inbox, so check the programme’s own site.",
    d.evidence && !d.evidence_verified && "The quote couldn’t be matched to the source word for word, so check the original.",
  ].filter(Boolean) as string[];
  return (
    <div className="more">
      <div><h3>For you</h3><ul>{know.map((k) => <li key={k}>{k}</li>)}</ul></div>
      <div><h3>The offer</h3>
        <p className="top">{d.headline}{/[.!?]$/.test(d.headline) ? "" : "."}</p>
        {also.map((x) => <p key={x.id} className="soft">Also reported as: {lowerFirst(offerLine(x))}{x.ends_on && `, until ${fmtDate(x.ends_on)}`}.</p>)}
        {d.evidence && <p className="soft">{mine ? `Your note: ${lowerFirst(d.evidence)}` : `“${d.evidence}”`}</p>}
        {careful.map((c) => <p key={c} className="alert plain">{c}</p>)}
        <p className="sm">{source && (source.href ? <a className="link" href={source.href} target="_blank" rel="noopener noreferrer">{source.text}</a> : <span className="soft">{source.text}</span>)}
          {d.sources.length > 1 && <span className="soft"> and {d.sources.length - 1} earlier</span>}
          {mine && <button type="button" className="link danger gap" onClick={() => onDelete(d)}>Delete</button>}</p>
      </div>
    </div>
  );
}

// ── Adding one he spotted himself ───────────────────────────────────────────

export function AddDeal({ scoreCards, onSave }: { scoreCards: ScoreCard[]; onSave: (row: ManualDealRow) => Promise<string | null> }) {
  const [f, setF] = useState<ManualDealInput>(EMPTY_MANUAL_DEAL);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof ManualDealInput>(k: K, v: ManualDealInput[K]) => { setF((old) => ({ ...old, [k]: v })); setError(null); };
  const transfer = f.kind === "transfer_bonus";
  const mine = new Set(scoreCards.map((c) => bankOfIssuer(c.issuer)));
  const banks = (Object.keys(BANK_NAMES) as BankKey[]).sort((a, b) => Number(mine.has(b)) - Number(mine.has(a)));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const now = new Date();
    const built = buildManualDeal(f, now.toISOString(), istDay(now), crypto.randomUUID());
    if (!built.ok) return setError(built.error);
    setSaving(true);
    const failed = await onSave(built.row).catch(() => "Couldn’t reach cardIQ. Please try again.");
    setSaving(false);
    setError(failed);
  };

  return <>
    <h2 className="top">Add a deal</h2>
    <form className="form" onSubmit={submit}>
      <Seg label="Kind of deal" value={f.kind} onChange={(v) => set("kind", v)} options={[["buy_points", "Points on sale"], ["transfer_bonus", "Transfer bonus"]] as const} />
      <label className="f">{transfer ? "Points move to" : "Programme"}
        <select value={f.program} onChange={(e) => set("program", e.target.value as ProgramKey)}><option value="">Choose one</option><ProgramOptions /></select></label>
      {transfer ? <label className="f">From
        <select value={f.fromBank} onChange={(e) => set("fromBank", e.target.value as BankKey)}><option value="">Choose a bank</option>
          {banks.map((b) => <option key={b} value={b}>{BANK_NAMES[b]}</option>)}</select></label>
        : <div><span className="lb gapb">Offer</span><Seg label="Bonus or discount" value={f.measure} onChange={(v) => set("measure", v)} options={[["bonus", "Bonus points"], ["discount", "Money off"]] as const} /></div>}
      <div className="two">
        <label className="f">{!transfer && f.measure === "discount" ? "Discount, %" : "Bonus, %"}<input inputMode="decimal" placeholder="45" value={f.pct} onChange={(e) => set("pct", e.target.value)} /></label>
        <label className="f">Ends on<input type="date" value={f.endsOn} onChange={(e) => set("endsOn", e.target.value)} /></label>
      </div>
      <label className="f">Link, if you have one<input type="url" placeholder="https://" value={f.link} onChange={(e) => set("link", e.target.value)} /></label>
      <label className="f">Note<input placeholder="App only, minimum 5,000 points" value={f.note} onChange={(e) => set("note", e.target.value)} /></label>
      {error && <p role="alert" className="alert">{error}</p>}
      <button className="btn" disabled={saving}>{saving ? "Saving…" : "Save deal"}</button>
    </form>
  </>;
}
