"use client";

// Plan: start from a route or a destination, see the best way to pay for it
// with points, then every other way. All sums come from planTrip(); all
// sentences come from words.ts; this file only lays them out.

import { useId, useMemo, useState } from "react";
import { checkedRange, pricesFor, type AwardPrice } from "@/lib/award-prices/book";
import { placeName } from "@/lib/award-prices/places";
import { accorValue, coveredTrips, effort, planTrip, pointsMoved, type Option, type Source, type TopUp } from "@/lib/award-prices/plan";
import { fmtDate, fmtNum } from "@/lib/format";
import { ALL_PROGRAMS, fmtMoney, isHotel, listOf, lowerFirst, plural, progGroup, progName, progUnit } from "@/lib/points/labels";
import { oneOf, useRemembered, wholeBetween } from "@/lib/points/remembered";
import { tripName, tripOf, tripPlace, type Trip } from "@/lib/points/trip";
import { nextOf, type PlanWallet } from "@/lib/points/wallet";
import { anyHotel, bestWords, goodToKnow, sourceLine, stepsFor } from "@/lib/points/words";
import { istDay } from "@/lib/rewards/dates";
import { PROGRAM_GROUPS, type ProgramKey } from "@/lib/transfer-partners/programs";
import { Chain, Chevron, CityInput, CityList, Filter, Mark, Prog, Seg, Sort, Stepper, StyleSeg, useMore, type Style } from "./ui";
import type { PriceCheck } from "./usePriceCheck";

/** Where a flight starts when he flies to the city he usually leaves from. */
const BACKUP_HOME = "DEL";
const MOST_TRAVELLERS = 9, MOST_NIGHTS = 14;
/** The family flies together, so a plan starts with three seats, never one. */
const FAMILY_SEATS = 3;
const FIRST_ROWS = 7;

export type PlanProps = {
  book: AwardPrice[];
  wallet: PlanWallet;
  now: Date;
  trip: Trip | null;
  onTrip: (trip: Trip) => void;
  /** Start page narrowed to one programme ("Plan with KrisFlyer"). */
  only: ProgramKey | null;
  onOnly: (program: ProgramKey | null) => void;
  /** The city he flies from. */
  home: string;
  setHome: (key: string) => void;
  check: PriceCheck;
  health: { ok: boolean; text: string };
  /** A transfer bonus running now for one of his cards, by programme. */
  offers: Partial<Record<ProgramKey, string>>;
};

type Choices = {
  style: Style; setStyle: (v: Style) => void;
  travellers: number; setTravellers: (v: number) => void;
  nights: number; setNights: (v: number) => void;
};

export default function Plan(props: PlanProps) {
  const [style, setStyle] = useRemembered<Style>("style", "luxury", oneOf("economy", "luxury"));
  const [travellers, setTravellers] = useRemembered("travellers", FAMILY_SEATS, wholeBetween(1, MOST_TRAVELLERS));
  const [nights, setNights] = useRemembered("nights", 3, wholeBetween(1, MOST_NIGHTS));
  const choices: Choices = { style, setStyle, travellers, setTravellers, nights, setNights };
  return <>
    <CityList />
    {props.trip ? <Results key={props.trip.kind} {...props} {...choices} trip={props.trip} /> : <Start {...props} {...choices} />}
  </>;
}

// ── Start ───────────────────────────────────────────────────────────────────

function Start({ book, wallet, onTrip, only, onOnly, style, setStyle, travellers, nights, setNights, home, setHome }: PlanProps & Choices) {
  const [from, setFrom] = useState(home);
  const [to, setTo] = useState<string | null>(null);
  const [place, setPlace] = useState<string | null>(null);
  const [flyError, setFlyError] = useState<string | null>(null);
  const [stayError, setStayError] = useState<string | null>(null);

  const rows = useMemo(() => {
    if (!only) return coveredTrips(book, style, wallet, home, nights, travellers);
    return book.filter((p) => p.program === only && p.style === style)
      .flatMap((p) => planTrip([p], p.kind === "hotel" ? nights : travellers, wallet))
      .sort((a, b) => Number(b.price.place.startsWith(`${home}>`)) - Number(a.price.place.startsWith(`${home}>`)) || effort(a.topUp) - effort(b.topUp) || a.total - b.total);
  }, [only, book, style, wallet, home, nights, travellers]);
  const { shown, hidden, showAll } = useMore(rows, 10, `${only}${style}`);

  return <>
    <div className="between"><h2>Where to?</h2><StyleSeg value={style} onChange={setStyle} /></div>
    <div className="doors">
      <form className="panel door" onSubmit={(e) => {
        e.preventDefault();
        if (!to) return setFlyError("Where do you want to fly?");
        if (from === to) return setFlyError("Choose two different cities.");
        setHome(from);
        onTrip({ kind: "flight", from, to });
      }}>
        <header>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true"><path d="M10.2 13.8 3 11.4l1.6-1.6 7 .6L16.8 5c1-1 2.8-1.3 3.3-.8s.2 2.3-.8 3.3l-5.4 5.2.6 7-1.5 1.5-2.8-7.4Zm0 0L6.5 17.5" /></svg>
          <div><h2>Fly a route</h2><p className="soft sm">Every way to pay for it with points</p></div>
        </header>
        <div className="r">
          <CityInput label="From" value={from} onCity={(c) => { setFrom(c.key); setFlyError(null); }} />
          <CityInput label="To" value={to} placeholder="Singapore" error={flyError} onCity={(c) => { setTo(c.key); setFlyError(null); }} />
        </div>
        <button className="btn">See ways to fly</button>
      </form>
      <form className="panel door" onSubmit={(e) => {
        e.preventDefault();
        if (!place) return setStayError("Where do you want to stay?");
        onTrip({ kind: "hotel", place });
      }}>
        <header>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><path d="M3 19V6m0 9.5h18V19m0-3.500V13a3 3 0 0 0-3-3h-7v5.500" /><circle cx="7" cy="11.500" r="1.800" /></svg>
          <div><h2>Stay at a destination</h2><p className="soft sm">Hotels there you can cover with points</p></div>
        </header>
        <div className="r">
          <CityInput label="City or place" value={place} placeholder="Singapore" error={stayError} onCity={(c) => { setPlace(c.key); setStayError(null); }} />
          <Stepper label="Nights" value={nights} min={1} max={MOST_NIGHTS} onChange={setNights} />
        </div>
        <button className="btn">See places to stay</button>
      </form>
    </div>

    <div className="between list-head">
      <h2>{only ? `Trips with ${progName(only)} ${progUnit(only)}` : "Already covered by your points"}</h2>
      {only && <button type="button" className="link" onClick={() => onOnly(null)}>Show all programmes</button>}
    </div>
    {rows.length ? <div className="panel rows">
      <div className="hd idea"><span>Trip</span><span>On</span><span>Pay with</span><span className="num">Points</span><span className="num">{only ? "You transfer" : "You have"}</span></div>
      {shown.map((o) => {
        const { price } = o;
        return (
          <button key={`${price.kind}${price.place}${o.id}`} type="button" className="row idea" onClick={() => onTrip(tripOf(price.kind, price.place))}>
            <b>{placeName(price.place)}{price.kind === "hotel" ? `, ${plural(nights, "night")}` : travellers > 1 ? `, ${travellers} seats` : ""}</b>
            <span className="soft">{price.title}{price.kind === "flight" && price.detail ? `, ${lowerFirst(price.detail)}` : ""}</span>
            <span className="path plain">{only ? <Chain moves={shownMoves(o.topUp)} program={price.program} /> : <Prog program={price.program} />}</span>
            <b className="num">{fmtNum(o.total)}</b>
            <span className="num soft">{only ? <Transfer o={o} /> : <>{fmtNum(o.topUp.have ?? 0)}{o.by && <><br /><span className="sm">in {o.by}’s account</span></>}</>}</span>
          </button>
        );
      })}
      {hidden > 0 && <More hidden={hidden} onClick={showAll} />}
    </div> : <p className="panel empty soft">{only
      ? `No ${style} trips are saved for ${progName(only)} yet. Choose a route or a city above.`
      : `No ${style} trip in the price book is fully covered yet. Choose a route or a city above to see what to top up.`}</p>}
  </>;
}

const More = ({ hidden, onClick }: { hidden: number; onClick: () => void }) => (
  <button type="button" className="row show-more" onClick={onClick}><span className="link">Show {hidden} more</span></button>
);

// ── Results ─────────────────────────────────────────────────────────────────

type SortKey = "least" | "few" | "stops" | "cash";
const SORTERS: Record<SortKey, (a: Option, b: Option) => number> = {
  least: () => 0, // already the planner's order
  few: (a, b) => a.total - b.total,
  stops: (a, b) => (a.price.stops ?? 9) - (b.price.stops ?? 9),
  cash: (a, b) => (b.cash ?? -1) - (a.cash ?? -1),
};

function Results({ book, wallet, now, trip, onTrip, check, health, offers, ...c }: Omit<PlanProps, "trip"> & Choices & { trip: Trip }) {
  const hotel = trip.kind === "hotel";
  const units = hotel ? c.nights : c.travellers;
  const place = tripPlace(trip);
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useRemembered<SortKey>(hotel ? "sort-stay" : "sort-fly", "least", oneOf(...(hotel ? ["least", "few", "cash"] : ["least", "few", "stops"])));
  const [open, setOpen] = useState<string | null>(null);

  const found = useMemo(() => pricesFor(book, trip.kind, place, c.style), [book, trip.kind, place, c.style]);
  const options = useMemo(() => planTrip(found.prices, units, wallet), [found, units, wallet]);
  const otherStyle: Style = c.style === "luxury" ? "economy" : "luxury";
  const [best, ...rest] = options;

  const keyOf = (o: Option) => (hotel ? o.price.program : progGroup(o.price.program));
  const present = new Set(rest.map(keyOf));
  const filters = [{ key: "all", label: "All" }, ...(hotel
    ? ALL_PROGRAMS.filter((k) => present.has(k)).map((k) => ({ key: k as string, label: progName(k) }))
    : PROGRAM_GROUPS.filter((g) => present.has(g.key)).map((g) => ({ key: g.key as string, label: g.label, group: g.key })))];
  const picked = filters.some((f) => f.key === filter) ? filter : "all";
  // Hotels priced in different currencies can't be put in order of price.
  const oneCurrency = new Set(rest.map((o) => o.price.currency)).size === 1;
  const sorted = sort === "cash" && !oneCurrency ? "least" : sort;
  const list = rest.filter((o) => picked === "all" || keyOf(o) === picked).sort(SORTERS[sorted]);
  const { shown, hidden, showAll } = useMore(list, FIRST_ROWS, `${place}${c.style}${picked}${sorted}`);

  const switchTo = (kind: "flight" | "hotel") => {
    if (kind === trip.kind) return;
    if (trip.kind === "flight") onTrip({ kind: "hotel", place: trip.to });
    else onTrip({ kind: "flight", from: c.home === trip.place ? (trip.place === BACKUP_HOME ? "BLR" : BACKUP_HOME) : c.home, to: trip.place });
  };

  return <>
    <div className={`panel query ${hotel ? "qs" : "qf"}`}>
      <div className="w"><Seg label="Trip" value={trip.kind} onChange={switchTo} options={[["flight", "Fly"], ["hotel", "Stay"]] as const} /></div>
      {trip.kind === "flight" ? <Route trip={trip} onTrip={onTrip} onHome={c.setHome} /> : <CityInput label="City or place" value={trip.place} onCity={(city) => onTrip({ kind: "hotel", place: city.key })} />}
      {hotel ? <Stepper label="Nights" value={c.nights} min={1} max={MOST_NIGHTS} onChange={c.setNights} />
        : <Stepper label="Travellers" value={c.travellers} min={1} max={MOST_TRAVELLERS} onChange={c.setTravellers} />}
      <div className={hotel ? "w" : "style"}><StyleSeg value={c.style} onChange={c.setStyle} /></div>
    </div>

    {!best ? <Nothing trip={trip} style={c.style} check={check}
      other={pricesFor(book, trip.kind, place, otherStyle).prices.length ? otherStyle : null} onOther={() => c.setStyle(otherStyle)} />
      : <Best o={best} units={units} wallet={wallet} now={now} offer={offers[best.price.program]}
        fresh={<Fresh trip={trip} prices={found.prices} check={check} />} />}
    {found.reversed && best && trip.kind === "flight" && <p className="note">These prices are for {placeName(`${trip.to}>${trip.from}`)}. Airlines usually charge the same in both directions.</p>}

    {rest.length > 0 && <>
      <div className="tools">
        <h2>{hotel ? "Other places" : "Other ways"}</h2>
        {filters.length > 2 && <Filter label={hotel ? "Hotel group" : "Alliance"} value={picked} options={filters} onChange={(v) => { setFilter(v); setOpen(null); }} />}
        <Sort<SortKey> value={sorted} onChange={setSort} options={[["least", "Least to transfer"], ["few", hotel ? "Fewest points" : "Fewest miles"],
          ...(!hotel ? [["stops", "Nonstop first"] as const] : oneCurrency ? [["cash", "Highest cash price"] as const] : [])]} />
      </div>
      <div className="panel rows">
        {hotel ? <div className="hd stay"><span>Hotel</span><span>Pay with</span><span className="num">Cash a night</span><span className="num">Points, {plural(units, "night")}</span><span className="num">You transfer</span><span /></div>
          : <div className="hd fly"><span>Pay with</span><span>Fly on</span><span className="num">Miles needed</span><span className="num">You transfer</span><span /></div>}
        {shown.map((o) => <Row key={o.id} o={o} units={units} wallet={wallet} offer={offers[o.price.program]} open={open === o.id} onToggle={() => setOpen(open === o.id ? null : o.id)} />)}
        {hidden > 0 && <More hidden={hidden} onClick={showAll} />}
      </div>
    </>}
    {hotel && accorValue(wallet.held.accor ?? 0) > 0 && <div className="panel rows accor"><div className="row">
      <span><b><Mark group="hotel" /> Accor hotels</b> <span className="soft">Raffles, Fairmont, Sofitel, ibis. Points come off the bill, €40 for every 2,000.</span></span>
      <b className="num">€{fmtNum(accorValue(wallet.held.accor!))} off</b>
    </div></div>}
    {hotel && <AnyHotel nights={c.nights} wallet={wallet} />}
    {best && <p className="note">{hotel
      ? "Lowest prices seen. Hotels change these with demand, so check your dates before you move any points. Transfers can’t be undone."
      : "Lowest prices seen, one way for each person. Busy dates can cost more, so find the seat on the airline’s site before you move any points. Transfers can’t be undone."}</p>}
    <p className={`note ${health.ok ? "" : "alert"}`}>{health.text}</p>
  </>;
}

function Route({ trip, onTrip, onHome }: { trip: Extract<Trip, { kind: "flight" }>; onTrip: (t: Trip) => void; onHome: (key: string) => void }) {
  const [clash, setClash] = useState<"from" | "to" | null>(null);
  const change = (end: "from" | "to", key: string) => {
    const next = { ...trip, [end]: key };
    if (next.from === next.to) return setClash(end);
    setClash(null);
    if (end === "from") onHome(key);
    onTrip(next);
  };
  const message = "Choose two different cities.";
  return <>
    <CityInput label="From" value={trip.from} error={clash === "from" ? message : null} onCity={(c) => change("from", c.key)} />
    <CityInput label="To" value={trip.to} error={clash === "to" ? message : null} onCity={(c) => change("to", c.key)} />
  </>;
}

/** The transfer to draw: what to move, or the nearest thing to it when short. */
const shownMoves = (t: TopUp) => (t.gap === 0 ? [] : t.short === 0 ? t.moves : t.wanted ? [t.wanted] : []);
/** "EDGE" says it on its own; every other card's points need the card's name.
 *  A family member's card is named on the line below instead. */
const tag = (s: Source) => (s.owner ? "" : s.unit === "EDGE" ? " EDGE" : ` ${s.name}`);

/** `named` when the row already names the card, so it isn't said twice. */
export function Transfer({ o: { topUp: t, by, parts }, named = false }: { o: Pick<Option, "topUp" | "by" | "parts">; named?: boolean }) {
  if (t.gap === 0) return <><span className="ok"><span className="wide">Nothing</span><span className="only">No transfer</span></span>
    {(parts || by) && <><br /><span className="sm soft">{parts ? `${parts.length} accounts` : `${by}’s account`}</span></>}</>;
  if (t.short === 0) {
    const [m] = t.moves;
    const one = t.moves.length === 1;
    return <><b><span className="only">Move </span>{fmtNum(pointsMoved(t))}{one && tag(m.source)}</b><br />
      <span className="sm soft">{one && (named || !m.source.owner) ? `of ${fmtNum(m.source.balance ?? 0)}` : `${t.moves.every((x) => !x.hops.length) ? "free " : ""}from ${listOf(t.moves.map((x) => x.source.name))}`}</span></>;
  }
  if (!t.wanted) return <span className="soft">No card reaches it</span>;
  const { source, points, over } = t.wanted;
  return <><b><span className="only">Needs </span>{fmtNum(points)}{tag(source)}</b><br />
    <span className="sm alert">{source.owner && !named ? `${source.name}: ` : ""}{source.balance == null ? "balance not added" : source.balance < points ? `${source.owner ? "has" : "you have"} ${fmtNum(source.balance)}` : over ? `over the ${over.per}ly limit` : "not enough"}</span></>;
}

function Details({ o, units, wallet, offer }: { o: Option; units: number; wallet: PlanWallet; offer?: string }) {
  const know = [...(offer ? [offer] : []), ...goodToKnow(o, units, wallet)];
  return (
    <div className="more">
      <div><h3>Steps</h3><ol>{stepsFor(o, units).map((s) => <li key={s}>{s}</li>)}</ol></div>
      <div><h3>Good to know</h3><ul>{know.map((s) => <li key={s}>{s}</li>)}</ul>
        <a className="link sm" href={o.price.source_url} target="_blank" rel="noopener noreferrer">{sourceLine(o)}</a></div>
    </div>
  );
}

function Best({ o, units, wallet, now, offer, fresh }: { o: Option; units: number; wallet: PlanWallet; now: Date; offer?: string; fresh: React.ReactNode }) {
  const hotel = isHotel(o.price.program);
  const w = bestWords(o, units, istDay(now), nextOf(wallet, o.by, o.price.program));
  const unit = progUnit(o.price.program);
  const holder = o.parts ? `${unit} in ${o.parts.length} accounts` : o.by ? `${unit} ${o.by} has` : `${unit} you have`;
  return (
    <section className="panel best with-fresh" aria-label={w.label}>
      <div className="in-best">
        <div className="t">
          <div><span className={w.reached ? "ok" : "alert"}>{w.label}</span><h2>{w.headline}</h2><p className="soft">{w.reason}</p></div>
          <div className="fig">
            <div><strong>{fmtNum(o.total)}</strong><span>{hotel ? `${unit}, ${plural(units, "night")}` : `${unit} needed`}</span></div>
            <div><strong>{o.topUp.have == null ? "None" : fmtNum(o.topUp.have)}</strong><span>{o.topUp.have == null ? "balance saved" : holder}</span></div>
            {o.cash != null && <div><strong>{fmtMoney(o.cash, o.price.currency)}</strong><span>{hotel ? "cash price a night" : "taxes, about"}</span></div>}
          </div>
        </div>
        <details><summary><span className="link">Steps and what to know</span></summary><Details o={o} units={units} wallet={wallet} offer={offer} /></details>
      </div>
      {fresh}
    </section>
  );
}

function Row({ o, units, wallet, offer, open, onToggle }: { o: Option; units: number; wallet: PlanWallet; offer?: string; open: boolean; onToggle: () => void }) {
  const id = useId();
  const { price } = o;
  const hotel = price.kind === "hotel";
  return <>
    <button type="button" className={`row ${hotel ? "stay" : "fly"}`} aria-expanded={open} aria-controls={id} onClick={onToggle}>
      {hotel ? <>
        <b>{price.title}</b>
        <span className="path plain"><Prog program={price.program} /></span>
        <span className="num pn">{o.cash == null ? "" : fmtMoney(o.cash, price.currency)}</span>
      </> : <>
        <Chain moves={shownMoves(o.topUp)} program={price.program} />
        <span>{price.title}<br /><span className="sm soft">{price.detail}</span></span>
      </>}
      <span className="num mi">{fmtNum(o.total)}<span className="only"> {progUnit(price.program)}</span></span>
      <span className="num tr"><Transfer o={o} named={!hotel} /></span>
      <Chevron />
    </button>
    <div id={id} hidden={!open}>{open && <Details o={o} units={units} wallet={wallet} offer={offer} />}</div>
  </>;
}

// ── Keeping prices fresh ────────────────────────────────────────────────────

const Checking = ({ trip }: { trip: Trip }) => (
  <span role="status"><i className="spin" aria-hidden="true" />Checking {tripName(trip)} now. This takes about a minute.</span>
);
const COST = "about a rupee on your Anthropic key";

function Fresh({ trip, prices, check }: { trip: Trip; prices: AwardPrice[]; check: PriceCheck }) {
  const state = check.stateOf(trip);
  const range = checkedRange(prices);
  if (state.status === "checking") return <div className="fresh"><Checking trip={trip} /></div>;
  const when = range && (range.oldest === range.newest ? `checked ${fmtDate(range.newest)}` : `checked between ${fmtDate(range.oldest)} and ${fmtDate(range.newest)}`);
  return (
    <div className="fresh">
      <span role={state.status === "idle" ? undefined : "status"}>
        {state.status === "failed" ? <span className="alert">{state.text}</span>
          : state.status === "done" ? <><b className="ok">Checked just now.</b> {state.text}</> : `Usual prices, ${when}.`}
      </span>
      <button type="button" className="link" title={`Looks up this ${trip.kind === "flight" ? "route" : "city"} now, ${COST}`} onClick={() => check.start(trip)}>
        {state.status === "failed" ? "Try again" : "Check prices again"}
      </button>
    </div>
  );
}

function Nothing({ trip, style, other, onOther, check }: { trip: Trip; style: Style; other: Style | null; onOther: () => void; check: PriceCheck }) {
  const state = check.stateOf(trip);
  const what = trip.kind === "flight" ? "flight" : "hotel";
  return (
    <section className="panel empty">
      <h2>{other ? `No ${style} ${what} prices for ${tripName(trip)} yet` : `No saved prices for ${tripName(trip)} yet`}</h2>
      {state.status === "checking" ? <p className="soft"><Checking trip={trip} /></p> : <>
        {state.status !== "idle" && <p role="status" className={state.status === "failed" ? "alert" : "soft"}>{state.text}</p>}
        <p className="soft">Looking them up takes about a minute and costs {COST}. cardIQ then keeps them fresh every month.</p>
        <div className="acts">
          <button type="button" className="btn" onClick={() => check.start(trip)}>{state.status === "idle" ? "Look them up" : "Look again"}</button>
          {other && <button type="button" className="btn q" onClick={onOther}>See {other} instead</button>}
        </div>
      </>}
    </section>
  );
}

const PRICED = ALL_PROGRAMS.filter((k) => isHotel(k) && k !== "accor" && k !== "postcard");

function AnyHotel({ nights, wallet }: { nights: number; wallet: PlanWallet }) {
  const [program, setProgram] = useState<ProgramKey>("marriott");
  const [typed, setTyped] = useState("");
  const answer = anyHotel(program, Number(typed.replace(/[,\s]/g, "") || NaN), nights, wallet);
  return (
    <div className="panel any">
      <div><h3>Another hotel?</h3><p className="soft sm">Type the points it asks for a night.</p></div>
      <label className="f">Programme<select value={program} onChange={(e) => setProgram(e.target.value as ProgramKey)}>
        {PRICED.map((k) => <option key={k} value={k}>{progName(k)}</option>)}
      </select></label>
      <label className="f">Points a night<input inputMode="numeric" value={typed} placeholder="75,000" onChange={(e) => setTyped(e.target.value)} /></label>
      <p aria-live="polite">{!answer ? <span className="soft">You’ll see the cheapest way to cover it.</span> : <>
        {answer.covered && <span className="ok">Covered. </span>}{answer.text}{answer.extra && <span className="soft"> {answer.extra}</span>}
      </>}</p>
    </div>
  );
}
