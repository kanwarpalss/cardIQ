import { describe, expect, it } from "vitest";
import { DAY_MS, DiningIndex, dueAt, dueListings, placeListing, summarize, type CanonState, type ListingState } from "./place";
import type { PageDetails, Platform } from "./types";

const NOW = Date.UTC(2027, 0, 2, 12);

function canon(id: string, over: Partial<CanonState> = {}): CanonState {
  return { id, name: id, area: null, lat: null, lng: null, cuisines: [], priceForTwo: null, rating: null, listingIds: new Set(), ...over };
}

function listing(id: string, platform: Platform, restaurantId: string | null, over: Partial<ListingState> = {}): ListingState {
  return { id, platform, restaurantId, checkedAt: null, status: null, listedAt: NOW, bestPct: null, headline: null, ...over };
}

const read = (over: Partial<ListingState> = {}): Partial<ListingState> => ({ checkedAt: NOW - DAY_MS, status: "ok", ...over });

function page(name: string, lat: number | null, lng: number | null, over: Partial<PageDetails> = {}): PageDetails {
  return { name, area: "Koramangala", lat, lng, cuisines: [], priceForTwo: null, rating: null, offers: [], ...over };
}

function ids() {
  let n = 0;
  return () => `new-${++n}`;
}

// About 11 m per 0.0001° of latitude here.
const KORA = { lat: 12.9352, lng: 77.6245 };

describe("placeListing", () => {
  it("gives a first-seen restaurant a row of its own, with its position", () => {
    const idx = new DiningIndex();
    idx.addListing(listing("d1", "district", null));
    const p = placeListing(idx, "d1", page("Copper Pot Cafe", KORA.lat, KORA.lng), ids());
    expect(p).toMatchObject({ created: true, previous: null, emptied: null });
    expect(p.canon).toMatchObject({ id: "new-1", name: "Copper Pot Cafe", lat: KORA.lat, lng: KORA.lng });
    expect(idx.listings.get("d1")!.restaurantId).toBe("new-1");
    expect(idx.near(KORA.lat, KORA.lng).map((c) => c.id)).toEqual(["new-1"]);
  });

  it("puts the same place on two platforms in one row, and keeps District's name", () => {
    const idx = new DiningIndex();
    idx.addCanon(canon("r1", { name: "Copper Pot Cafe", ...KORA, priceForTwo: 1800 }));
    idx.addListing(listing("d1", "district", "r1", read()));
    idx.addListing(listing("s1", "swiggy", null));
    const p = placeListing(idx, "s1", page("COPPER POT CAFE - Koramangala", KORA.lat + 0.0003, KORA.lng, { priceForTwo: 1200, cuisines: ["Cafe"] }), ids());
    expect(p).toMatchObject({ created: false });
    expect(p.canon.id).toBe("r1");
    expect(p.canon.name).toBe("Copper Pot Cafe");
    expect(p.canon.priceForTwo).toBe(1800); // District's price stands
    expect(p.canon.cuisines).toEqual(["Cafe"]); // …but a gap is filled
    expect(p.canon.lat).toBe(KORA.lat);
  });

  it("lets District take over the name when Swiggy was read first", () => {
    const idx = new DiningIndex();
    idx.addCanon(canon("r1", { name: "COPPER POT CAFE", ...KORA }));
    idx.addListing(listing("s1", "swiggy", "r1", read()));
    idx.addListing(listing("d1", "district", null));
    const p = placeListing(idx, "d1", page("Copper Pot Cafe", KORA.lat + 0.0001, KORA.lng), ids());
    expect(p.canon.id).toBe("r1");
    expect(p.canon.name).toBe("Copper Pot Cafe");
    expect(p.canon.lat).toBeCloseTo(KORA.lat + 0.0001, 6);
  });

  it("never merges two outlets of a chain on the same platform, however close", () => {
    const idx = new DiningIndex();
    idx.addCanon(canon("r1", { name: "Third Wave Coffee", ...KORA }));
    idx.addListing(listing("d1", "district", "r1", read()));
    idx.addListing(listing("d2", "district", null));
    const p = placeListing(idx, "d2", page("Third Wave Coffee", KORA.lat + 0.0001, KORA.lng), ids());
    expect(p.created).toBe(true);
    expect(p.canon.id).not.toBe("r1");
  });

  it("keeps same-named places a few kilometres apart separate", () => {
    const idx = new DiningIndex();
    idx.addCanon(canon("r1", { name: "Meghana Foods", ...KORA }));
    idx.addListing(listing("d1", "district", "r1", read()));
    idx.addListing(listing("s1", "swiggy", null));
    const p = placeListing(idx, "s1", page("Meghana Foods", KORA.lat + 0.02, KORA.lng), ids());
    expect(p.created).toBe(true);
  });

  it("does not merge a different restaurant next door", () => {
    const idx = new DiningIndex();
    idx.addCanon(canon("r1", { name: "Copper Pot Cafe", ...KORA }));
    idx.addListing(listing("d1", "district", "r1", read()));
    idx.addListing(listing("s1", "swiggy", null));
    expect(placeListing(idx, "s1", page("Burma Burma", KORA.lat, KORA.lng), ids()).created).toBe(true);
  });

  it("claims an old unread row (guessed name, no position) and corrects it", () => {
    const idx = new DiningIndex();
    idx.addCanon(canon("old", { name: "copper pot cafe koramangala" }));
    idx.addListing(listing("d1", "district", "old"));
    const p = placeListing(idx, "d1", page("Copper Pot Cafe", KORA.lat, KORA.lng, { rating: 4.4 }), ids());
    expect(p).toMatchObject({ created: false, previous: null });
    expect(p.canon).toMatchObject({ id: "old", name: "Copper Pot Cafe", lat: KORA.lat, rating: 4.4 });
  });

  it("moves a listing off a shared old row once that row belongs to another place, and drops an emptied row", () => {
    const idx = new DiningIndex();
    // May 2026 put two outlets' pages on one row.
    idx.addCanon(canon("old", { name: "dominos pizza" }));
    idx.addListing(listing("d1", "district", "old"));
    idx.addListing(listing("d2", "district", "old"));
    const first = placeListing(idx, "d1", page("Domino's Pizza", KORA.lat, KORA.lng), ids());
    expect(first.canon.id).toBe("old");
    idx.listings.get("d1")!.checkedAt = NOW;
    idx.listings.get("d1")!.status = "ok";
    const second = placeListing(idx, "d2", page("Domino's Pizza", KORA.lat + 0.03, KORA.lng), ids());
    expect(second).toMatchObject({ created: true, previous: "old", emptied: null });
    expect(idx.canons.get("old")!.listingIds).toEqual(new Set(["d1"]));

    // A lone listing moving to an existing match leaves its old row empty: it goes.
    idx.addCanon(canon("lonely", { name: "Domino's Pizza", lat: KORA.lat + 0.0002, lng: KORA.lng }));
    idx.addListing(listing("s1", "swiggy", "lonely", read()));
    const third = placeListing(idx, "s1", page("Dominos Pizza", KORA.lat + 0.0001, KORA.lng), ids());
    expect(third).toMatchObject({ created: false, previous: "lonely", emptied: "lonely" });
    expect(third.canon.id).toBe("old");
    expect(idx.canons.has("lonely")).toBe(false);
    expect(idx.near(KORA.lat, KORA.lng).some((c) => c.id === "lonely")).toBe(false);
  });

  it("joins a read Swiggy row rather than claiming its own old row, so one place is never two rows", () => {
    const idx = new DiningIndex();
    idx.addCanon(canon("may-row", { name: "copper pot cafe koramangala" }));
    idx.addListing(listing("d1", "district", "may-row"));
    idx.addCanon(canon("swiggy-row", { name: "COPPER POT CAFE", ...KORA }));
    idx.addListing(listing("s1", "swiggy", "swiggy-row", read()));
    const p = placeListing(idx, "d1", page("Copper Pot Cafe", KORA.lat, KORA.lng), ids());
    expect(p).toMatchObject({ created: false, previous: "may-row", emptied: "may-row" });
    expect(p.canon.id).toBe("swiggy-row");
    expect(p.canon.name).toBe("Copper Pot Cafe");
  });

  it("keeps a read listing in place when its page still matches", () => {
    const idx = new DiningIndex();
    idx.addCanon(canon("r1", { name: "Copper Pot Cafe", ...KORA }));
    idx.addListing(listing("d1", "district", "r1", read()));
    const p = placeListing(idx, "d1", page("Copper Pot Café", KORA.lat, KORA.lng), ids());
    expect(p).toMatchObject({ created: false, previous: null, emptied: null });
    expect(p.canon.id).toBe("r1");
  });

  it("places a page with no position without looking for neighbours", () => {
    const idx = new DiningIndex();
    idx.addCanon(canon("r1", { name: "Copper Pot Cafe", ...KORA }));
    idx.addListing(listing("d1", "district", "r1", read()));
    idx.addListing(listing("e1", "eazydiner", null));
    const p = placeListing(idx, "e1", page("Copper Pot Cafe", null, null), ids());
    expect(p.created).toBe(true);
    expect(p.canon.lat).toBeNull();
  });

  it("refuses an unknown listing loudly", () => {
    expect(() => placeListing(new DiningIndex(), "nope", page("x", 1, 1), ids())).toThrow(/unknown listing/);
  });
});

describe("summarize", () => {
  it("shows only listings read since the rebuild and still listed, best offer first", () => {
    const idx = new DiningIndex();
    idx.addCanon(canon("r1"));
    idx.addListing(listing("d1", "district", "r1", read({ bestPct: 10, headline: "FLAT 10% OFF" })));
    idx.addListing(listing("s1", "swiggy", "r1", read({ bestPct: 15, headline: "Flat 15% off on Total Bill", checkedAt: NOW - 2 * DAY_MS })));
    idx.addListing(listing("e1", "eazydiner", "r1", { bestPct: 50, headline: "May 2026 offer" })); // never read
    idx.addListing(listing("x1", "eazydiner", "r1", read({ bestPct: 60, headline: "closed", listedAt: NOW - 30 * DAY_MS })));
    expect(summarize(idx, "r1", NOW)).toEqual({
      platforms: ["district", "swiggy"],
      best_discount_pct: 15,
      best_offer: "Flat 15% off on Total Bill",
      checked_at: new Date(NOW - DAY_MS).toISOString(),
    });
  });

  it("falls back to an offer with no percentage, and is empty for an unread row", () => {
    const idx = new DiningIndex();
    idx.addCanon(canon("r1"));
    idx.addListing(listing("s1", "swiggy", "r1", read({ headline: "Free dessert" })));
    idx.addListing(listing("d1", "district", "r1", read({ headline: "Flat ₹250 OFF" })));
    expect(summarize(idx, "r1", NOW)).toMatchObject({ best_discount_pct: null, best_offer: "Flat ₹250 OFF" });
    idx.addCanon(canon("r2"));
    expect(summarize(idx, "r2", NOW)).toEqual({ platforms: [], best_discount_pct: null, best_offer: null, checked_at: null });
  });

  it("does not count a page that could not be read", () => {
    const idx = new DiningIndex();
    idx.addCanon(canon("r1"));
    idx.addListing(listing("d1", "district", "r1", read({ status: "failed", bestPct: 40, headline: "x" })));
    expect(summarize(idx, "r1", NOW).platforms).toEqual([]);
  });
});

describe("dueAt and dueListings", () => {
  const l = (over: Partial<ListingState>) => listing("a", "district", null, over);
  it("reads a never-read page first and waits by what the page had", () => {
    expect(dueAt(l({}), NOW)).toBe(0);
    const t = NOW - 10 * DAY_MS;
    expect(dueAt(l({ checkedAt: t, status: "ok", headline: "10% off" }), NOW)).toBe(t + 6 * DAY_MS - 6 * 3_600_000);
    expect(dueAt(l({ checkedAt: t, status: "ok", headline: null }), NOW)).toBe(t + 27 * DAY_MS - 6 * 3_600_000);
    expect(dueAt(l({ checkedAt: t, status: "failed" }), NOW)).toBe(t + DAY_MS - 6 * 3_600_000);
    expect(dueAt(l({ checkedAt: t, status: "gone" }), NOW)).toBe(t + 30 * DAY_MS - 6 * 3_600_000);
  });
  it("never reads a page its platform no longer lists", () => {
    expect(dueAt(l({ listedAt: null }), NOW)).toBe(Infinity);
    expect(dueAt(l({ listedAt: NOW - 22 * DAY_MS }), NOW)).toBe(Infinity);
  });
  it("lists due pages of one platform, longest-waiting first", () => {
    const idx = new DiningIndex();
    idx.addListing(listing("b", "district", null, { checkedAt: NOW - 8 * DAY_MS, status: "ok", headline: "x" }));
    idx.addListing(listing("c", "district", null));
    idx.addListing(listing("a", "district", null, { checkedAt: NOW - 7 * DAY_MS, status: "ok", headline: "x" }));
    idx.addListing(listing("d", "district", null, { checkedAt: NOW - DAY_MS, status: "ok", headline: "x" }));
    idx.addListing(listing("s", "swiggy", null));
    expect(dueListings(idx, "district", NOW).map((x) => x.id)).toEqual(["c", "b", "a"]);
  });
});
