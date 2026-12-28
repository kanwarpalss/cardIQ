// Turns "I want this trip" into "use these miles, or move this many points from
// this card". Pure arithmetic: no screen, no network. Every number Plan shows
// comes from here, and transfers can't be undone, so anything uncertain (a card
// with no saved balance, a bank's yearly cap) is reported, never assumed away.
//
// A family plans together. Each person's bank points only ever go to their own
// airline or hotel account; from there they reach someone else's only where
// member-rules.ts says the programme lets two adults share for free. Where it
// doesn't, the plan books from one person's account, or splits the booking.

import { bridgeChains, convertAlong, pathsTo, type Hop, type Path } from "@/lib/transfer-partners/math";
import type { TransferSpec } from "@/lib/transfer-partners/cards";
import { MEMBER_RULES } from "@/lib/transfer-partners/member-rules";
import { PROGRAMS, type ProgramKey } from "@/lib/transfer-partners/programs";
import type { AwardPrice, Style } from "./book";

/** Whose account or card it is. null = his own. */
export type Person = string | null;

/** Somewhere points can come from: a bank card, or miles that move onward. */
export type Source = {
  id: string;
  /** A family member's name. Missing = his own. */
  owner?: Person;
  name: string;
  /** What the bank calls its points ("EDGE", "points"). */
  unit: string;
  /** null = no balance saved. Never treated as enough. */
  balance: number | null;
} & ({ spec: TransferSpec; program?: undefined } | { spec?: undefined; program: ProgramKey });

/** Marriott's smallest transfer to an airline. Avios have none. */
const PROGRAM_RULES: Partial<Record<ProgramKey, { min: number }>> = { marriott: { min: 3000 } };

type Rules = Pick<TransferSpec, "min" | "increment"> | undefined;
/** `points` leave the source. `member` is set when the cap is the programme's
 *  own, on what one member can send or receive, in that programme's points. */
type Limit = { points: number; per: "month" | "year"; member?: { who: "sender" | "receiver"; most: number } };
/** Every cap that applies. `key` is shared by cards the bank counts together.
 *  `rate` is how many source points one unit of the cap takes. */
type Way = { path: Path; rules: Rules; minUnits: number; limits: (Limit & { key: string; rate: number })[]; share: Shared | null };
/** Points already used from each cap by earlier moves in the same plan. */
type Spent = Map<string, number>;

/** The last step when the points belong to someone else: into the booker's account. */
export type Shared = { from: Person; to: Person; how: "transfer" | "pool" };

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
  /** Set when the bank or programme won't move this many in one go-round. */
  over: Limit | null;
  /** Set when the points then go from one person's account to another's. */
  share: Shared | null;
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

/** Every way from a source into `booker`'s account at `target`. Another
 *  person's points only get there where the programme lets two adults share. */
function waysTo(source: Source, target: ProgramKey, units: number, booker: Person): Way[] {
  const owner = source.owner ?? null;
  if (owner === booker) return ownWays(source, target, units);
  const rule = MEMBER_RULES[target].share;
  if (!rule) return [];
  const there: Way[] = source.program === target
    ? [{ path: { product_key: source.id, hops: [] }, rules: undefined, minUnits: 0, limits: [], share: null }]
    : ownWays(source, target, units);
  return there.map((way) => {
    const rate = way.path.hops.reduce((x, h) => (x * h.ratio.from) / h.ratio.to, 1);
    const caps = (rule.caps ?? []).map((c) => ({
      per: c.per, points: c.points, rate, member: { who: c.who, most: c.points },
      key: ["share", target, c.who, c.who === "sender" ? owner : booker, c.per].join("|"),
    }));
    return { ...way, minUnits: Math.max(way.minUnits, rule.min ?? 0), limits: [...way.limits, ...caps], share: { from: owner, to: booker, how: rule.how } };
  });
}

function ownWays(source: Source, target: ProgramKey, units: number): Way[] {
  if (!source.spec) {
    return bridgeChains(source.program, target).map((chain) => ({
      path: { product_key: source.id, hops: chain.map((b) => ({ program: b.to, ratio: b.ratio, bonus: b.bonus, note: b.note })) },
      rules: PROGRAM_RULES[source.program], minUnits: 0, limits: [], share: null,
    }));
  }
  const { spec } = source;
  return pathsTo(spec, target, units).map((path) => {
    const first = spec.partners.find((p) => p.program === path.hops[0].program);
    const limits = (spec.limits ?? [])
      .filter((l) => (!l.group || l.group === first?.group) && (!l.program || l.program === first?.program))
      .map((l) => ({
        // Banks count a cap per customer, so each person has their own.
        per: l.per, key: [source.owner ?? "", spec.product_key, l.group, l.program, l.per].join("|"), rate: 1,
        points: l.points ?? Math.floor(((l.units ?? 0) * path.hops[0].ratio.from) / path.hops[0].ratio.to),
      }));
    return { path, rules: spec, minUnits: path.hops.length === 1 ? first?.min_units ?? 0 : 0, limits, share: null };
  });
}

/** The cap that bites first, after what this plan already used. */
function tightest(way: Way, spent: Spent): Limit | null {
  const left = way.limits.map((l): Limit => ({
    per: l.per, points: Math.floor(Math.max(0, l.points - (spent.get(l.key) ?? 0)) * l.rate), ...(l.member ? { member: l.member } : {}),
  }));
  return left.sort((a, b) => a.points - b.points)[0] ?? null;
}

/** The cheapest way to land `units` from one source in `booker`'s account,
 *  whatever its balance. */
export function cheapestMove(source: Source, target: ProgramKey, units: number, booker: Person = null, spent: Spent = new Map()): Move | null {
  let best: Move | null = null;
  for (const way of waysTo(source, target, units, booker)) {
    const points = pointsNeeded(way.path, units, way.rules, way.minUnits);
    if (points == null) continue;
    if (best && (points > best.points || (points === best.points && way.path.hops.length >= best.hops.length))) continue;
    const limit = tightest(way, spent);
    best = {
      source, hops: way.path.hops, points, lands: arrives(points, way.path, way.rules),
      over: limit && points > limit.points ? limit : null, share: way.share,
    };
  }
  return best;
}

/** The most one source can add from the balance it has, within the bank's cap. */
function mostFrom(source: Source, target: ProgramKey, booker: Person, spent: Spent): Move | null {
  let best: Move | null = null;
  for (const way of waysTo(source, target, source.balance ?? 0, booker)) {
    const spare = Math.min(source.balance ?? 0, tightest(way, spent)?.points ?? Infinity);
    const lands = arrives(spare, way.path, way.rules);
    if (lands <= 0 || lands < way.minUnits || (best && lands <= best.lands)) continue;
    // The fewest points that still land the same amount: no reason to move spares.
    const points = pointsNeeded(way.path, lands, way.rules, way.minUnits);
    if (points != null) best = { source, hops: way.path.hops, points, lands, over: null, share: way.share };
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
/** What a move costs him. Points a family member already holds in the same
 *  programme only change accounts, so they are used before any card's. */
const costOf = (moves: Move[]) => moves.reduce((sum, m) => sum + (m.hops.length ? m.points : 0), 0);

/** What `booker` has to move to have `need` in their account at `program`. */
export function topUp(program: ProgramKey, need: number, have: number | null, sources: Source[], booker: Person = null): TopUp {
  const gap = Math.max(0, need - (have ?? 0));
  const base = { need, have, gap };
  if (gap === 0) return { ...base, moves: [], short: 0, wanted: null, maybe: null };

  const single = sources.map((s) => cheapestMove(s, program, gap, booker)).filter((m): m is Move => !!m)
    .sort((a, b) => costOf([a]) - costOf([b]) || a.points - b.points || Number(!!a.share) - Number(!!b.share) || a.hops.length - b.hops.length);
  const pick = single.find(affordable);
  const maybe = single.find((m) => m.source.balance == null && !m.over && (!pick || m.points < costOf([pick]))) ?? null;
  const alone: TopUp | null = pick ? { ...base, moves: [pick], short: 0, wanted: null, maybe } : null;
  if (alone && (!pick!.hops.length || !single.some((m) => !m.hops.length && m.source.balance))) return alone;

  // No one card covers it, or a family member's saved points would cut what the
  // card has to move: combine, those first, then the card that loses least.
  const pool = sources.filter((s) => (s.balance ?? 0) > 0)
    .map((s) => mostFrom(s, program, booker, new Map())).filter((m): m is Move => !!m)
    .sort((a, b) => Number(!!a.hops.length) - Number(!!b.hops.length) || b.lands / b.points - a.lands / a.points || Number(!!a.share) - Number(!!b.share) || b.lands - a.lands)
    .map((m) => m.source);
  const moves: Move[] = [];
  const spent: Spent = new Map();
  let left = gap;
  for (const source of pool) {
    if (left <= 0) break;
    const exact = cheapestMove(source, program, left, booker, spent);
    const move = exact && affordable(exact) ? exact : mostFrom(source, program, booker, spent);
    if (!move) continue;
    moves.push(move);
    left -= move.lands;
    const way = waysTo(source, program, move.lands, booker).find((w) => w.path.hops[0]?.program === move.hops[0]?.program && w.path.hops.length === move.hops.length);
    // A member's cap counts the programme's points, a bank's counts the card's.
    for (const l of way?.limits ?? []) spent.set(l.key, (spent.get(l.key) ?? 0) + (l.member ? move.lands : move.points));
  }
  if (left > 0) return alone ?? { ...base, moves: [], short: left, wanted: single.find((m) => m.hops.length) ?? single[0] ?? null, maybe };
  // A later, bigger move can make an earlier small one pointless.
  for (const m of [...moves]) {
    if (moves.reduce((sum, x) => sum + x.lands, 0) - m.lands >= gap) moves.splice(moves.indexOf(m), 1);
  }
  return alone && costOf(moves) >= costOf(alone.moves) ? alone : { ...base, moves, short: 0, wanted: null, maybe };
}

export const pointsMoved = (t: TopUp) => t.moves.reduce((sum, m) => sum + m.points, 0);

/** For sorting: nothing to move, then fewest card points, then what you can't
 *  cover yet, then what none of your cards reach. */
export const effort = (t: TopUp) =>
  t.short === 0 ? costOf(t.moves) + t.moves.length : t.wanted ? MOST_POINTS * 2 + t.wanted.points : MOST_POINTS * 4;

// ── Whole trips ─────────────────────────────────────────────────────────────

/** Nights you pay points for. Marriott gives every fifth night of one stay;
 *  Hilton does too, but only to members with status. */
export function nightsCharged(program: ProgramKey, nights: number, hiltonStatus = false): number {
  const fifthFree = program === "marriott" || (program === "hilton" && hiltonStatus);
  return fifthFree ? nights - Math.floor(nights / 5) : nights;
}

/** A family member's own airline and hotel accounts. */
export type Member = {
  owner: string;
  held: Partial<Record<ProgramKey, number>>;
  expires?: Partial<Record<ProgramKey, string>>;
  hiltonStatus?: boolean;
};

export type Wallet = {
  /** His own saved balances by programme. Missing = none saved. */
  held: Partial<Record<ProgramKey, number>>;
  family?: Member[];
  /** Everyone's cards and movable points. Each one says whose it is. */
  sources: Source[];
  /** The same cards under rates a bank has already announced, if any. */
  later?: Source[];
  /** Day the next batch expires, by programme. */
  expires?: Partial<Record<ProgramKey, string>>;
  hiltonStatus?: boolean;
};

/** One account's share of a booking: this many seats or nights, from here. */
export type Part = { by: Person; units: number; total: number; topUp: TopUp };

export type Option = {
  id: string;
  price: AwardPrice;
  /** Whose account books it. null = his own. */
  by: Person;
  /** Set when it takes separate bookings from two or more accounts; `topUp`
   *  then adds them up. */
  parts: Part[] | null;
  /** The cheapest single move the plan avoids: on his own points when it uses
   *  someone else's, or on one booking when it makes several. */
  alone: Move | null;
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
  const then = same ? cheapestMove(same, program, t.gap, bookerOf(move)) : null;
  return then && then.points > move.points ? then.points : null;
}

/** Whose account a move ends up in. */
export const bookerOf = (m: Move): Person => (m.share ? m.share.to : m.source.owner ?? null);

/** Everyone whose account could book, himself first. */
const people = (w: Wallet): Person[] => [null, ...(w.family ?? []).map((f) => f.owner)];
const memberOf = (w: Wallet, who: Person): Pick<Wallet, "held" | "expires" | "hiltonStatus"> =>
  (who == null ? w : w.family?.find((f) => f.owner === who) ?? { held: {} });
export const heldBy = (w: Wallet, who: Person, program: ProgramKey): number | null => memberOf(w, who).held[program] ?? null;

export type Filled = { by: Person; total: number; topUp: TopUp; alone: Move | null };

/** The best account to book from, and what to move into it. Fewest card points
 *  wins, then fewest transfers, and his own account wins a tie. `totalFor` can
 *  differ by person: a fifth night is free only with that person's status. */
export function fill(program: ProgramKey, totalFor: (who: Person) => number, wallet: Wallet): Filled {
  const all = people(wallet).map((by) => {
    const total = totalFor(by);
    return { by, total, topUp: topUp(program, total, heldBy(wallet, by, program), wallet.sources, by) };
  });
  const covered = all.filter((c) => c.topUp.short === 0)
    .sort((a, b) => costOf(a.topUp.moves) - costOf(b.topUp.moves) || a.topUp.moves.length - b.topUp.moves.length);
  const nearest = [...all].sort((a, b) => a.topUp.short - b.topUp.short || Number(!a.topUp.wanted) - Number(!b.topUp.wanted));
  const best = covered[0] ?? nearest[0];
  const t = best.topUp;

  // Someone's card with no saved balance may do it for less, from any account.
  const enough = t.short === 0 && (t.moves.length === 1 || !costOf(t.moves)) ? costOf(t.moves) : Infinity;
  const maybe = t.gap === 0 ? null : all.flatMap((c) => c.topUp.maybe ?? [])
    .filter((m) => m.points < enough).sort((a, b) => a.points - b.points)[0] ?? null;

  const shared = best.by != null || t.moves.some((m) => m.source.owner);
  const own = shared && t.short === 0
    ? topUp(program, totalFor(null), heldBy(wallet, null, program), wallet.sources.filter((s) => !s.owner)) : null;
  return { ...best, topUp: { ...t, maybe }, alone: own?.short === 0 && own.moves.length === 1 ? own.moves[0] : null };
}

/** What a stay of this many nights takes, for any hotel price he types. */
export const fillStay = (program: ProgramKey, perNight: number, nights: number, wallet: Wallet): Filled =>
  fill(program, (who) => perNight * nightsCharged(program, nights, memberOf(wallet, who).hiltonStatus), wallet);

/** Separate bookings from two or more accounts: he covers what he can, then
 *  whoever covers most. Each uses only their own points, so no balance is
 *  counted twice; with `saved`, only what is already in the accounts. */
function split(program: ProgramKey, units: number, totalFor: (who: Person, units: number) => number, wallet: Wallet, saved: boolean): Part[] | null {
  const own = (by: Person, n: number): Part => {
    const total = totalFor(by, n);
    const sources = saved ? [] : wallet.sources.filter((s) => (s.owner ?? null) === by);
    return { by, units: n, total, topUp: topUp(program, total, heldBy(wallet, by, program), sources, by) };
  };
  const most = people(wallet).map((by) => {
    let n = 0;
    while (n < units && own(by, n + 1).topUp.short === 0) n++;
    return { by, n };
  }).filter((x) => x.n > 0).sort((a, b) => Number(a.by != null) - Number(b.by != null) || b.n - a.n);
  const parts: Part[] = [];
  let left = units;
  for (const { by, n } of most) {
    if (left > 0) parts.push(own(by, Math.min(n, left)));
    left -= n;
  }
  return left <= 0 && parts.length > 1 ? parts : null;
}

const addUp = (parts: Part[]): TopUp => ({
  need: parts.reduce((n, p) => n + p.topUp.need, 0), have: parts.reduce((n, p) => n + (p.topUp.have ?? 0), 0),
  gap: parts.reduce((n, p) => n + p.topUp.gap, 0), moves: parts.flatMap((p) => p.topUp.moves), short: 0, wanted: null, maybe: null,
});

const NEVER = "9999-12-31";

/** Every option for a trip, best first. `units` is travellers or nights. */
export function planTrip(prices: AwardPrice[], units: number, wallet: Wallet): Option[] {
  if (!Number.isSafeInteger(units) || units < 1) return [];
  const options = prices.map((price): Option => {
    const hotel = price.kind === "hotel";
    const totalFor = (who: Person, n: number) => price.points * (hotel ? nightsCharged(price.program, n, memberOf(wallet, who).hiltonStatus) : n);
    const one = fill(price.program, (who) => totalFor(who, units), wallet);
    // Separate bookings only when they save moving any card points, or when no
    // one account can pay for all of it.
    const several = units > 1 && !!wallet.family?.length;
    const parts = !several ? null
      : one.topUp.short > 0 ? split(price.program, units, totalFor, wallet, false)
      : costOf(one.topUp.moves) > 0 ? split(price.program, units, totalFor, wallet, true) : null;
    const single = one.topUp.short === 0 && one.topUp.moves.length === 1 ? one.topUp.moves[0] : null;
    const t = parts ? addUp(parts) : one.topUp;
    return {
      id: `${price.program}|${price.title}|${price.detail}`, price, topUp: t, parts, by: parts ? parts[0].by : one.by,
      alone: parts ? single : one.alone, total: parts ? parts.reduce((n, p) => n + p.total, 0) : one.total,
      cash: price.cash == null ? null : hotel ? price.cash : price.cash * units,
      later: laterCost(t, price.program, wallet.later),
    };
  });
  // Cash value per point only compares hotels priced in one currency.
  const currencies = new Set(options.map((o) => o.price.currency));
  const value = (o: Option) =>
    o.price.kind === "hotel" && currencies.size === 1 && o.price.cash ? o.price.cash / o.price.points : 0;
  const expiry = (o: Option) => memberOf(wallet, o.by).expires?.[o.price.program] ?? NEVER;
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

/** Trips the saved balances already pay for, one per programme and place:
 *  this many seats, or nights in one room. */
export function coveredTrips(book: AwardPrice[], style: Style, wallet: Wallet, home: string, nights = 3, seats = 1, most = 5): Option[] {
  const where = (p: AwardPrice) => p.place.split(">").at(-1)!;
  const covered = book.filter((p) => p.style === style)
    .flatMap((p) => planTrip([p], p.kind === "hotel" ? nights : seats, wallet))
    .filter((o) => o.topUp.gap === 0 && o.topUp.have != null && !o.parts)
    .sort((a, b) =>
      Number(a.by != null) - Number(b.by != null)
      || Number(a.price.kind === "hotel") - Number(b.price.kind === "hotel")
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

/** Miles and hotel points that can move onward, as sources for a top-up. In a
 *  family, so do points that can be shared as they are (`sharing`). */
export function programSources(held: Wallet["held"], owner: Person = null, sharing = owner != null): Source[] {
  return (Object.keys(held) as ProgramKey[])
    .filter((k) => (held[k] ?? 0) > 0 && (k === "marriott" || PROGRAMS[k].unit === "Avios" || (sharing && MEMBER_RULES[k].share)))
    .map((k) => ({
      id: `program:${owner ? `${owner}:` : ""}${k}`, name: owner ? `${owner}’s ${PROGRAMS[k].name}` : PROGRAMS[k].name,
      unit: PROGRAMS[k].unit, balance: held[k]!, program: k, ...(owner ? { owner } : {}),
    }));
}
