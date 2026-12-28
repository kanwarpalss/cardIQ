// Turns "I want this trip" into "use these miles, or move this many points from
// this card". Pure arithmetic: no screen, no network. Every number Plan shows
// comes from here, and transfers can't be undone, so anything uncertain (a card
// with no saved balance, a bank's yearly cap) is reported, never assumed away.

import { bridgeChains, convertAlong, pathsTo, type Hop, type Path } from "@/lib/transfer-partners/math";
import type { TransferSpec } from "@/lib/transfer-partners/cards";
import { PROGRAMS, type ProgramKey } from "@/lib/transfer-partners/programs";
import type { AwardPrice, Style } from "./book";

/** Somewhere points can come from: a bank card, or miles that move onward. */
export type Source = {
  id: string;
  name: string;
  /** What the bank calls its points ("EDGE", "points"). */
  unit: string;
  /** null = no balance saved. Never treated as enough. */
  balance: number | null;
} & ({ spec: TransferSpec; program?: undefined } | { spec?: undefined; program: ProgramKey });

/** Marriott's smallest transfer to an airline. Avios have none. */
const PROGRAM_RULES: Partial<Record<ProgramKey, { min: number }>> = { marriott: { min: 3000 } };

type Rules = Pick<TransferSpec, "min" | "increment"> | undefined;
type Limit = { points: number; per: "month" | "year" };
/** Every cap that applies. `key` is shared by cards the bank counts together. */
type Way = { path: Path; rules: Rules; minUnits: number; limits: (Limit & { key: string })[] };
/** Points already used from each cap by earlier moves in the same plan. */
type Spent = Map<string, number>;

/** What arrives, or 0 when a stop on the way is too small to move on. */
function arrives(points: number, path: Path, rules: Rules): number {
  for (let i = 1; i < path.hops.length; i++) {
    const least = PROGRAM_RULES[path.hops[i - 1].program]?.min;
    if (least && convertAlong(points, { ...path, hops: path.hops.slice(0, i) }, rules) < least) return 0;
  }
  return convertAlong(points, path, rules);
}

export type Move = {
  source: Source;
  hops: Hop[];
  /** Points that leave the card. */
  points: number;
  /** Miles that arrive; can be a few over, because banks move round amounts. */
  lands: number;
  /** Set when the bank won't move this many in one go-round. */
  over: Limit | null;
};

const MOST_POINTS = 1_000_000_000;

/** Fewest source points that land at least `units`, or null if none do.
 *  Searches the real transfer rules instead of inverting the ratio, so
 *  minimums, round amounts, bonuses and per-hop rounding are all exact. */
export function pointsNeeded(path: Path, units: number, rules?: Rules, minUnits = 0): number | null {
  if (!Number.isSafeInteger(units) || units <= 0) return null;
  const want = Math.max(units, minUnits);
  const lands = (points: number) => arrives(points, path, rules);
  let high = 1;
  while (lands(high) < want) {
    high *= 2;
    if (high > MOST_POINTS) return null;
  }
  let low = Math.floor(high / 2);
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (lands(mid) >= want) high = mid; else low = mid;
  }
  return high;
}

function waysTo(source: Source, target: ProgramKey, units: number): Way[] {
  if (!source.spec) {
    return bridgeChains(source.program, target).map((chain) => ({
      path: { product_key: source.id, hops: chain.map((b) => ({ program: b.to, ratio: b.ratio, bonus: b.bonus, note: b.note })) },
      rules: PROGRAM_RULES[source.program], minUnits: 0, limits: [],
    }));
  }
  const { spec } = source;
  return pathsTo(spec, target, units).map((path) => {
    const first = spec.partners.find((p) => p.program === path.hops[0].program);
    const limits = (spec.limits ?? [])
      .filter((l) => (!l.group || l.group === first?.group) && (!l.program || l.program === first?.program))
      .map((l) => ({
        per: l.per, key: [spec.product_key, l.group, l.program, l.per].join("|"),
        points: l.points ?? Math.floor(((l.units ?? 0) * path.hops[0].ratio.from) / path.hops[0].ratio.to),
      }));
    return { path, rules: spec, minUnits: path.hops.length === 1 ? first?.min_units ?? 0 : 0, limits };
  });
}

/** The cap that bites first, after what this plan already used. */
function tightest(way: Way, spent: Spent): Limit | null {
  const left = way.limits.map((l) => ({ per: l.per, points: Math.max(0, l.points - (spent.get(l.key) ?? 0)) }));
  return left.sort((a, b) => a.points - b.points)[0] ?? null;
}

/** The cheapest way to land `units` from one source, whatever its balance. */
export function cheapestMove(source: Source, target: ProgramKey, units: number, spent: Spent = new Map()): Move | null {
  let best: Move | null = null;
  for (const way of waysTo(source, target, units)) {
    const points = pointsNeeded(way.path, units, way.rules, way.minUnits);
    if (points == null) continue;
    if (best && (points > best.points || (points === best.points && way.path.hops.length >= best.hops.length))) continue;
    const limit = tightest(way, spent);
    best = {
      source, hops: way.path.hops, points, lands: arrives(points, way.path, way.rules),
      over: limit && points > limit.points ? limit : null,
    };
  }
  return best;
}

/** The most one source can add from the balance it has, within the bank's cap. */
function mostFrom(source: Source, target: ProgramKey, spent: Spent): Move | null {
  let best: Move | null = null;
  for (const way of waysTo(source, target, source.balance ?? 0)) {
    const spare = Math.min(source.balance ?? 0, tightest(way, spent)?.points ?? Infinity);
    const lands = arrives(spare, way.path, way.rules);
    if (lands <= 0 || lands < way.minUnits || (best && lands <= best.lands)) continue;
    // The fewest points that still land the same amount: no reason to move spares.
    const points = pointsNeeded(way.path, lands, way.rules, way.minUnits);
    if (points != null) best = { source, hops: way.path.hops, points, lands, over: null };
  }
  return best;
}

export type TopUp = {
  need: number;
  /** Saved balance in the programme; null when none is saved. */
  have: number | null;
  gap: number;
  /** What to move. Empty when nothing is needed or the balances don't stretch. */
  moves: Move[];
  /** Units still missing after moving everything that helps. 0 = covered. */
  short: number;
  /** When short: the cheapest single move, to show how far off it is. */
  wanted: Move | null;
  /** A card with no saved balance that would do it for fewer points. */
  maybe: Move | null;
};

const affordable = (m: Move) => m.source.balance != null && m.source.balance >= m.points && !m.over;

export function topUp(program: ProgramKey, need: number, have: number | null, sources: Source[]): TopUp {
  const gap = Math.max(0, need - (have ?? 0));
  const base = { need, have, gap };
  if (gap === 0) return { ...base, moves: [], short: 0, wanted: null, maybe: null };

  const single = sources.filter((s) => s.program !== program)
    .map((s) => cheapestMove(s, program, gap)).filter((m): m is Move => !!m)
    .sort((a, b) => a.points - b.points || a.hops.length - b.hops.length);
  const pick = single.find(affordable);
  const maybe = single.find((m) => m.source.balance == null && !m.over && (!pick || m.points < pick.points)) ?? null;
  if (pick) return { ...base, moves: [pick], short: 0, wanted: null, maybe };

  // No one card covers it: combine, using the card that loses least first.
  const pool = sources.filter((s) => s.program !== program && (s.balance ?? 0) > 0)
    .map((s) => mostFrom(s, program, new Map())).filter((m): m is Move => !!m)
    .sort((a, b) => b.lands / b.points - a.lands / a.points || b.lands - a.lands)
    .map((m) => m.source);
  const moves: Move[] = [];
  const spent: Spent = new Map();
  let left = gap;
  for (const source of pool) {
    if (left <= 0) break;
    const exact = cheapestMove(source, program, left, spent);
    const move = exact && affordable(exact) ? exact : mostFrom(source, program, spent);
    if (!move) continue;
    moves.push(move);
    left -= move.lands;
    const way = waysTo(source, program, move.lands).find((w) => w.path.hops[0].program === move.hops[0].program && w.path.hops.length === move.hops.length);
    for (const l of way?.limits ?? []) spent.set(l.key, (spent.get(l.key) ?? 0) + move.points);
  }
  if (left > 0) return { ...base, moves: [], short: left, wanted: single[0] ?? null, maybe };
  // A later, bigger move can make an earlier small one pointless.
  for (const m of [...moves]) {
    if (moves.reduce((sum, x) => sum + x.lands, 0) - m.lands >= gap) moves.splice(moves.indexOf(m), 1);
  }
  return { ...base, moves, short: 0, wanted: null, maybe };
}

export const pointsMoved = (t: TopUp) => t.moves.reduce((sum, m) => sum + m.points, 0);

/** For sorting: nothing to move, then fewest points, then what you can't cover
 *  yet, then what none of your cards reach. */
export const effort = (t: TopUp) =>
  t.short === 0 ? pointsMoved(t) : t.wanted ? MOST_POINTS * 2 + t.wanted.points : MOST_POINTS * 4;

// ── Whole trips ─────────────────────────────────────────────────────────────

/** Nights you pay points for. Marriott gives every fifth night of one stay;
 *  Hilton does too, but only to members with status. */
export function nightsCharged(program: ProgramKey, nights: number, hiltonStatus = false): number {
  const fifthFree = program === "marriott" || (program === "hilton" && hiltonStatus);
  return fifthFree ? nights - Math.floor(nights / 5) : nights;
}

export type Wallet = {
  /** Saved balances by programme. Missing = none saved. */
  held: Partial<Record<ProgramKey, number>>;
  sources: Source[];
  /** The same cards under rates a bank has already announced, if any. */
  later?: Source[];
  /** Day the next batch expires, by programme. */
  expires?: Partial<Record<ProgramKey, string>>;
  hiltonStatus?: boolean;
};

export type Option = {
  id: string;
  price: AwardPrice;
  /** Points for everyone, or for the whole stay. */
  total: number;
  /** Taxes for everyone; for a hotel, the cash price of one night. */
  cash: number | null;
  topUp: TopUp;
  /** Card points the same move takes once announced rates start, if more. */
  later: number | null;
};

function laterCost(t: TopUp, program: ProgramKey, later: Source[] | undefined): number | null {
  const move = t.moves.length === 1 ? t.moves[0] : t.moves.length === 0 ? t.wanted : null;
  if (!move || !later) return null;
  const same = later.find((s) => s.id === move.source.id);
  const then = same ? cheapestMove(same, program, t.gap) : null;
  return then && then.points > move.points ? then.points : null;
}

const NEVER = "9999-12-31";

/** Every option for a trip, best first. `units` is travellers or nights. */
export function planTrip(prices: AwardPrice[], units: number, wallet: Wallet): Option[] {
  if (!Number.isSafeInteger(units) || units < 1) return [];
  const options = prices.map((price): Option => {
    const hotel = price.kind === "hotel";
    const total = price.points * (hotel ? nightsCharged(price.program, units, wallet.hiltonStatus) : units);
    const t = topUp(price.program, total, wallet.held[price.program] ?? null, wallet.sources);
    return {
      id: `${price.program}|${price.title}|${price.detail}`, price, total, topUp: t,
      cash: price.cash == null ? null : hotel ? price.cash : price.cash * units,
      later: laterCost(t, price.program, wallet.later),
    };
  });
  // Cash value per point only compares hotels priced in one currency.
  const currencies = new Set(options.map((o) => o.price.currency));
  const value = (o: Option) =>
    o.price.kind === "hotel" && currencies.size === 1 && o.price.cash ? o.price.cash / o.price.points : 0;
  const expiry = (o: Option) => wallet.expires?.[o.price.program] ?? NEVER;
  const ranked = options.sort((a, b) =>
    effort(a.topUp) - effort(b.topUp)
    || (a.price.stops ?? 0) - (b.price.stops ?? 0)
    || value(b) - value(a)
    || expiry(a).localeCompare(expiry(b))
    || a.total - b.total);
  // Qatar, British Airways and Finnair sell the same seat for the same Avios:
  // keep only the account that is easiest to fill.
  const seen = new Set<string>();
  return ranked.filter((o) => {
    if (PROGRAMS[o.price.program].unit !== "Avios") return true;
    const seat = [o.price.title, o.price.stops, o.price.points].join("|");
    return seen.has(seat) ? false : !!seen.add(seat);
  });
}

/** Trips the saved balances already pay for, one per programme and place. */
export function coveredTrips(book: AwardPrice[], style: Style, wallet: Wallet, home: string, nights = 3, most = 5): Option[] {
  const where = (p: AwardPrice) => p.place.split(">").at(-1)!;
  const covered = book.filter((p) => p.style === style)
    .flatMap((p) => planTrip([p], p.kind === "hotel" ? nights : 1, wallet))
    .filter((o) => o.topUp.gap === 0 && o.topUp.have != null)
    .sort((a, b) =>
      Number(a.price.kind === "hotel") - Number(b.price.kind === "hotel")
      || Number(b.price.place.startsWith(`${home}>`)) - Number(a.price.place.startsWith(`${home}>`))
      || (a.price.stops ?? 0) - (b.price.stops ?? 0)
      || b.total - a.total);
  const out: Option[] = [];
  for (const o of covered) {
    if (out.length >= most) break;
    const clash = out.some((x) => x.price.program === o.price.program
      || (x.price.kind === o.price.kind && where(x.price) === where(o.price)));
    if (!clash) out.push(o);
  }
  return out;
}

/** Accor has no price chart: every 2,000 points take €40 off the hotel bill. */
export const accorValue = (points: number) =>
  Number.isFinite(points) && points > 0 ? Math.floor(points / 2000) * 40 : 0;

/** Miles and hotel points that can move onward, as sources for a top-up. */
export function programSources(held: Wallet["held"]): Source[] {
  return (Object.keys(held) as ProgramKey[])
    .filter((k) => (held[k] ?? 0) > 0 && (k === "marriott" || PROGRAMS[k].unit === "Avios"))
    .map((k) => ({ id: `program:${k}`, name: PROGRAMS[k].name, unit: PROGRAMS[k].unit, balance: held[k]!, program: k }));
}
