// Which restaurant a dining listing belongs to, and what a restaurant shows.
//
// A restaurant row is one place: one outlet at one address. Each platform
// listing (a District page, a Swiggy page, an EazyDiner entry) points at one
// restaurant. When a listing is read, `placeListing` decides:
//   1. keep it on its current restaurant, if that restaurant is the same
//      place (same name, close by) and holds no other read listing from the
//      same platform;
//   2. else move it to a nearby restaurant that is the same place;
//   3. else give it a restaurant of its own.
// Two outlets of a chain on one platform never share a row, however close.
// A restaurant left with no listings is dropped.
//
// Display fields (name, area, position, cuisines, price, rating) come from
// the best-ranked platform that has been read: District, then Swiggy, then
// EazyDiner. A lower-ranked platform only fills gaps.
//
// Pure and in memory: the refresh job loads every row once, asks this module,
// and writes the answer. Tests: place.test.ts.

import { haversineMeters, matchConfidence, type Confidence } from "./normalize";
import type { PageDetails, Platform } from "./types";

export const DAY_MS = 86_400_000;
/** A listing its platform has not named for this long has closed or moved; it no longer counts. */
export const LISTED_WITHIN_MS = 21 * DAY_MS;

export interface CanonState {
  id: string;
  name: string;
  area: string | null;
  lat: number | null;
  lng: number | null;
  cuisines: string[];
  priceForTwo: number | null;
  rating: number | null;
  listingIds: Set<string>;
}

export interface ListingState {
  id: string;
  platform: Platform;
  restaurantId: string | null;
  /** When its page was last read by this refresh (null: never). */
  checkedAt: number | null;
  status: "ok" | "gone" | "failed" | null;
  /** When the platform's own list last named it. */
  listedAt: number | null;
  bestPct: number | null;
  headline: string | null;
}

const RANK: Record<Platform, number> = { district: 0, swiggy: 1, eazydiner: 2 };
const CELL_DEG = 0.005; // about 550 m in Bangalore
const NEAR_M = 500;

const cellKey = (lat: number, lng: number) => `${Math.floor(lat / CELL_DEG)}:${Math.floor(lng / CELL_DEG)}`;

export class DiningIndex {
  readonly canons = new Map<string, CanonState>();
  readonly listings = new Map<string, ListingState>();
  private readonly grid = new Map<string, Set<string>>();

  addCanon(canon: CanonState): void {
    this.canons.set(canon.id, canon);
    this.index(canon);
  }

  addListing(listing: ListingState): void {
    this.listings.set(listing.id, listing);
    const canon = listing.restaurantId ? this.canons.get(listing.restaurantId) : undefined;
    if (canon) canon.listingIds.add(listing.id);
    else listing.restaurantId = null;
  }

  removeCanon(id: string): void {
    const canon = this.canons.get(id);
    if (!canon) return;
    this.unindex(canon);
    this.canons.delete(id);
  }

  setPosition(canon: CanonState, lat: number | null, lng: number | null): void {
    this.unindex(canon);
    canon.lat = lat;
    canon.lng = lng;
    this.index(canon);
  }

  /** Restaurants within about a kilometre (the 3×3 grid cells around the point). */
  near(lat: number, lng: number): CanonState[] {
    const r = Math.floor(lat / CELL_DEG), c = Math.floor(lng / CELL_DEG);
    const out: CanonState[] = [];
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        for (const id of this.grid.get(`${r + dr}:${c + dc}`) ?? []) {
          const canon = this.canons.get(id);
          if (canon) out.push(canon);
        }
      }
    }
    return out;
  }

  private index(canon: CanonState) {
    if (canon.lat == null || canon.lng == null) return;
    const key = cellKey(canon.lat, canon.lng);
    let cell = this.grid.get(key);
    if (!cell) this.grid.set(key, (cell = new Set()));
    cell.add(canon.id);
  }

  private unindex(canon: CanonState) {
    if (canon.lat == null || canon.lng == null) return;
    this.grid.get(cellKey(canon.lat, canon.lng))?.delete(canon.id);
  }
}

export interface Placement {
  canon: CanonState;
  created: boolean;
  /** The restaurant the listing was on before, when it moved. */
  previous: string | null;
  /** That restaurant, when the move left it with no listings (now dropped). */
  emptied: string | null;
}

const isRead = (l: ListingState | undefined) => !!l && l.checkedAt != null && l.status === "ok";

function samePlace(d: PageDetails, c: CanonState): Confidence {
  return matchConfidence({ name: d.name, area: d.area, lat: d.lat, lng: d.lng }, { name: c.name, area: c.area, lat: c.lat, lng: c.lng });
}

const CONF_ORDER: Record<Confidence, number> = { definite: 0, likely: 1, maybe: 2, no: 3 };

/** Decide where `listingId` belongs now that its page says `d`, and update the index to match. */
export function placeListing(index: DiningIndex, listingId: string, d: PageDetails, newId: () => string): Placement {
  const listing = index.listings.get(listingId);
  if (!listing) throw new Error(`placeListing: unknown listing ${listingId}`);
  const current = listing.restaurantId ? index.canons.get(listing.restaurantId) : undefined;

  /** Another read listing from this listing's platform is already on the restaurant. */
  const taken = (c: CanonState) => [...c.listingIds].some((id) => {
    if (id === listing.id) return false;
    const other = index.listings.get(id);
    return other?.platform === listing.platform && isRead(other);
  });
  const fits = (c: CanonState) => {
    const conf = samePlace(d, c);
    return conf === "definite" || conf === "likely";
  };
  // A restaurant nothing has read yet carries a guessed name and no position
  // (the May 2026 rows): this listing may claim it. Anything already read must match.
  const unread = (c: CanonState) => ![...c.listingIds].some((id) => id !== listing.id && isRead(index.listings.get(id)));

  const keepable = !!current && !taken(current) && (unread(current) || fits(current));
  // A row this listing shares with another read listing is settled: stay, so rows never flip.
  let target: CanonState | undefined = keepable && !unread(current!) ? current : undefined;

  // Otherwise join a read row for the same place nearby, if there is one. This is
  // how a Swiggy row and a District row for one place become one, whichever was read first.
  if (!target && d.lat != null && d.lng != null) {
    const here = { lat: d.lat, lng: d.lng };
    target = index.near(d.lat, d.lng)
      .filter((c) => c !== current && c.lat != null && c.lng != null && !taken(c) && !unread(c) && fits(c))
      .map((c) => ({ c, conf: samePlace(d, c), m: haversineMeters(here, { lat: c.lat!, lng: c.lng! }) }))
      .filter((x) => x.m <= NEAR_M)
      .sort((a, b) => CONF_ORDER[a.conf] - CONF_ORDER[b.conf] || a.m - b.m || a.c.id.localeCompare(b.c.id))[0]?.c;
  }

  if (!target && keepable) target = current;

  let created = false;
  if (!target) {
    target = { id: newId(), name: d.name, area: d.area, lat: null, lng: null, cuisines: [], priceForTwo: null, rating: null, listingIds: new Set() };
    index.addCanon(target);
    created = true;
  }

  let previous: string | null = null, emptied: string | null = null;
  if (target !== current) {
    if (current) {
      current.listingIds.delete(listing.id);
      previous = current.id;
      if (current.listingIds.size === 0) {
        index.removeCanon(current.id);
        emptied = current.id;
      }
    }
    target.listingIds.add(listing.id);
    listing.restaurantId = target.id;
  }

  // Lead platform: no other read listing here outranks this one.
  const leads = created || ![...target.listingIds].some((id) => {
    const other = index.listings.get(id);
    return id !== listing.id && isRead(other) && RANK[other!.platform] < RANK[listing.platform];
  });
  const take = <T>(mine: T, theirs: T, empty: (v: T) => boolean): T => (leads ? (empty(mine) ? theirs : mine) : empty(theirs) ? mine : theirs);
  const isNull = (v: unknown) => v == null || v === "";

  target.name = take(d.name, target.name, isNull);
  target.area = take(d.area, target.area, isNull);
  target.cuisines = take(d.cuisines, target.cuisines, (v) => v.length === 0);
  target.priceForTwo = take(d.priceForTwo, target.priceForTwo, isNull);
  target.rating = take(d.rating, target.rating, isNull);
  if (d.lat != null && d.lng != null && (leads || target.lat == null)) index.setPosition(target, d.lat, d.lng);

  return { canon: target, created, previous, emptied };
}

export interface RestaurantSummary {
  platforms: Platform[];
  best_discount_pct: number | null;
  best_offer: string | null;
  checked_at: string | null;
}

/** What the Dining screen shows for a restaurant: only listings read since the rebuild and still listed. */
export function summarize(index: DiningIndex, canonId: string, now: number): RestaurantSummary {
  const canon = index.canons.get(canonId);
  const live = [...(canon?.listingIds ?? [])]
    .map((id) => index.listings.get(id)!)
    .filter((l) => isRead(l) && l.listedAt != null && now - l.listedAt <= LISTED_WITHIN_MS);
  const platforms = [...new Set(live.map((l) => l.platform))].sort((a, b) => RANK[a] - RANK[b]);
  const withPct = live.filter((l) => l.bestPct != null).sort((a, b) => b.bestPct! - a.bestPct! || RANK[a.platform] - RANK[b.platform]);
  const best = withPct[0] ?? live.filter((l) => l.headline).sort((a, b) => RANK[a.platform] - RANK[b.platform])[0];
  const checked = live.reduce<number | null>((m, l) => (l.checkedAt != null && (m == null || l.checkedAt > m) ? l.checkedAt : m), null);
  return {
    platforms,
    best_discount_pct: withPct[0]?.bestPct ?? null,
    best_offer: best?.headline ?? null,
    checked_at: checked != null ? new Date(checked).toISOString() : null,
  };
}

/**
 * When a listing's page is next worth reading. Never read: now. Could not be
 * read: a day later. Has offers: after six days. No offers: after four weeks
 * (most Swiggy pages have none, and there are 55,000 of them). Gone: monthly,
 * in case it comes back. A listing its platform no longer lists is never due.
 */
export function dueAt(l: ListingState, now: number): number {
  if (l.listedAt == null || now - l.listedAt > LISTED_WITHIN_MS) return Infinity;
  if (l.checkedAt == null) return 0;
  const wait = l.status === "failed" ? DAY_MS
    : l.status === "gone" ? 30 * DAY_MS
    : l.headline ? 6 * DAY_MS
    : 27 * DAY_MS;
  // A few hours early still counts, so a nightly run does not miss a page by minutes.
  return l.checkedAt + wait - 6 * 3_600_000;
}

/** The listings of one platform that are due, the longest-waiting first. */
export function dueListings(index: DiningIndex, platform: Platform, now: number): ListingState[] {
  return [...index.listings.values()]
    .filter((l) => l.platform === platform)
    .map((l) => ({ l, due: dueAt(l, now) }))
    .filter((x) => x.due <= now)
    .sort((a, b) => a.due - b.due || a.l.id.localeCompare(b.l.id))
    .map((x) => x.l);
}
