import { describe, expect, it } from "vitest";
import { PROGRAMS } from "@/lib/transfer-partners/programs";
import { checkedRange, mergeBook, priceKey, pricesFor, type AwardPrice } from "./book";
import { CITIES, cityFor, placeName, routeKey } from "./places";
import { SEED } from "./seed";

const hotel = (over: Partial<AwardPrice> = {}): AwardPrice => ({
  kind: "hotel", place: "SIN", style: "luxury", program: "marriott", title: "The St. Regis", detail: "", stops: null,
  points: 50000, cash: 394, currency: "USD", moves: true, source_url: "https://example.com", checked_on: "2026-11-19", ...over,
});
const merge = (a: AwardPrice[], b: AwardPrice[]) => mergeBook(a, b, placeName);

describe("places", () => {
  it.each([["bangalore", "BLR"], ["  BENGALURU ", "BLR"], ["blr", "BLR"], ["Malé", "MLE"], ["male", "MLE"], ["New  York City", "NYC"], ["LHR", "LON"], ["São Paulo", "SAO"]])
  ("reads %s as %s", (typed, key) => expect(cityFor(typed)?.key).toBe(key));

  it("keeps an unlisted town as typed", () => {
    expect(cityFor("coonoor")).toEqual({ key: "coonoor", name: "Coonoor", country: "" });
    expect(placeName("BLR>coonoor")).toBe("Bengaluru to Coonoor");
    expect(placeName("st-ives")).toBe("St Ives");
  });

  it.each(["", " ", "a", "123", "<script>", "Goa; drop table", "BLR>SIN", "x".repeat(41), "東"])("refuses %j", (typed) => expect(cityFor(typed)).toBeNull());

  it("has no code or name that means two cities", () => {
    const keys = CITIES.map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const c of CITIES) expect(cityFor(c.name)?.key, c.name).toBe(c.key);
  });
});

describe("price book", () => {
  it("seeds only real programmes, whole points, dated https sources and unique entries", () => {
    for (const p of SEED) {
      expect(PROGRAMS[p.program].kind, p.title).toBe(p.kind === "hotel" ? "hotel" : "airline");
      expect(Number.isSafeInteger(p.points) && p.points > 0).toBe(true);
      expect(p.source_url).toMatch(/^https:\/\//);
      expect(p.checked_on).toMatch(/^2026-\d\d-\d\d$/);
      expect(placeName(p.place)).not.toMatch(/undefined|^$/);
    }
    expect(merge(SEED, []).length).toBe(SEED.length);
  });

  it("lets a newer check replace the seed, even when the hotel is named in full", () => {
    const book = merge([hotel()], [hotel({ title: "St. Regis Singapore", style: "economy", points: 58000, checked_on: "2027-01-28" })]);
    expect(book.map((p) => p.points)).toEqual([58000]);
  });

  it("ignores an older check, and junk rows", () => {
    expect(merge([hotel()], [hotel({ points: 1, checked_on: "2026-01-01" })])[0].points).toBe(50000);
    for (const bad of [{ points: 0 }, { points: NaN }, { points: 1.5 }, { program: "nope" as never }, { program: "toString" as never }])
      expect(merge([], [hotel(bad)])).toEqual([]);
  });

  it("keeps cabins, programmes and different hotels apart", () => {
    const flight = hotel({ kind: "flight", place: "BLR>SIN", title: "Singapore Airlines" });
    expect(priceKey(flight)).not.toBe(priceKey({ ...flight, style: "economy" }));
    expect(priceKey(flight)).not.toBe(priceKey({ ...flight, program: "krisflyer" }));
    expect(priceKey(hotel({ title: "Conrad Orchard" }), "Singapore")).not.toBe(priceKey(hotel({ title: "Conrad Marina Bay" }), "Singapore"));
    // A hotel whose whole name is the city must not collapse to nothing.
    expect(priceKey(hotel({ title: "Singapore" }), "Singapore")).toMatch(/singapore$/);
  });

  it("borrows the return direction only when nobody has checked this one, and says so", () => {
    const go = hotel({ kind: "flight", place: "BLR>SIN" });
    const [blr, sin] = [cityFor("BLR")!, cityFor("SIN")!];
    expect(pricesFor([go], "flight", routeKey(blr, sin), "luxury")).toEqual({ prices: [go], reversed: false });
    expect(pricesFor([go], "flight", routeKey(sin, blr), "luxury")).toEqual({ prices: [go], reversed: true });
    expect(pricesFor([go], "flight", routeKey(sin, blr), "economy")).toEqual({ prices: [], reversed: false });
    expect(pricesFor([hotel()], "hotel", "NIS", "luxury")).toEqual({ prices: [], reversed: false });
  });

  it("reports the oldest check, so one fresh price can't make the rest look fresh", () => {
    expect(checkedRange([hotel(), hotel({ checked_on: "2027-01-02" })])).toEqual({ oldest: "2026-11-19", newest: "2027-01-02" });
    expect(checkedRange([])).toBeNull();
  });
});
