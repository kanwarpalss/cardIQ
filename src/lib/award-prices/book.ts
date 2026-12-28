// The price book: what a trip typically costs in points. Two sources, one
// answer. SEED (seed.ts) holds public prices checked by hand; saved rows come
// from the monthly check and the "Check prices again" button (refresh.ts).
// For the same hotel or flight the newest check wins, and a price that a later
// check didn't mention keeps its own, older date.

import { PROGRAMS, type ProgramKey } from "@/lib/transfer-partners/programs";

export type Style = "economy" | "luxury";
export type PriceKind = "flight" | "hotel";

export type AwardPrice = {
  kind: PriceKind;
  /** "BLR>SIN" for a flight, a city key ("SIN") for a hotel. */
  place: string;
  style: Style;
  program: ProgramKey;
  /** The airline you fly, or the hotel. */
  title: string;
  /** "Business, nonstop", "Economy, via Chennai"; empty for hotels. */
  detail: string;
  stops: number | null;
  /** Points one way for one person, or for one night. The lowest usual price. */
  points: number;
  /** Taxes on the flight, or the cash price of a night. About right, not exact. */
  cash: number | null;
  currency: string | null;
  /** True when the programme changes this price with demand. */
  moves: boolean;
  source_url: string;
  /** YYYY-MM-DD the source was read. */
  checked_on: string;
  /** The price before the last change, when there was one. */
  previous_points?: number | null;
};

const squash = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
  .replace(/\b(the|hotel|hotels|resort|and|spa|by|a)\b/g, " ").replace(/[^a-z0-9]+/g, "");

/** Two readings with the same key are the same price. A flight has one starting
 *  price per programme and cabin, whichever airline a page credits it to. The
 *  city is dropped from a hotel's name: "The St. Regis" is "The St. Regis
 *  Singapore". */
export function priceKey(p: Pick<AwardPrice, "kind" | "place" | "style" | "program" | "title">, cityName = ""): string {
  if (p.kind === "flight") return [p.kind, p.place, p.style, p.program].join("|");
  const city = squash(cityName);
  const full = squash(p.title);
  const title = city && full.length > city.length ? full.replace(city, "") : full;
  // Style is left out: it is one hotel whichever list it was filed under.
  return [p.kind, p.place, p.program, title].join("|");
}

export function mergeBook(seed: AwardPrice[], saved: AwardPrice[], nameOfPlace: (place: string) => string): AwardPrice[] {
  const out = new Map<string, AwardPrice>();
  for (const p of [...seed, ...saved]) {
    if (!Object.hasOwn(PROGRAMS, p.program) || !Number.isSafeInteger(p.points) || p.points <= 0) continue;
    const key = priceKey(p, p.kind === "hotel" ? nameOfPlace(p.place) : "");
    const old = out.get(key);
    if (!old || p.checked_on >= old.checked_on) out.set(key, p);
  }
  return [...out.values()];
}

export type Found = { prices: AwardPrice[]; /** Priced from the opposite direction. */ reversed: boolean };

/** A price the last few checks of its place no longer mention is dropped. */
const GONE_AFTER_DAYS = 120;

/** Saved prices for a trip. A route nobody has checked borrows the return
 *  direction, which award charts price the same, and says so. */
export function pricesFor(book: AwardPrice[], kind: PriceKind, place: string, style: Style): Found {
  const at = (where: string) => {
    const here = book.filter((p) => p.kind === kind && p.place === where);
    const newest = Math.max(...here.map((p) => Date.parse(p.checked_on)));
    return here.filter((p) => p.style === style && newest - Date.parse(p.checked_on) <= GONE_AFTER_DAYS * 86400000);
  };
  const direct = at(place);
  if (direct.length || kind === "hotel") return { prices: direct, reversed: false };
  const back = at(place.split(">").reverse().join(">"));
  return { prices: back, reversed: back.length > 0 };
}

/** The oldest and newest check among some prices, for the "checked" line. */
export function checkedRange(prices: Pick<AwardPrice, "checked_on">[]): { oldest: string; newest: string } | null {
  if (!prices.length) return null;
  const days = prices.map((p) => p.checked_on).sort();
  return { oldest: days[0], newest: days[days.length - 1] };
}
