import { describe, expect, it } from "vitest";
import { AXIS_TRANSFER_CUTOVER, transferSpecFor } from "@/lib/transfer-partners/cards";
import { convertAlong, pathsTo } from "@/lib/transfer-partners/math";
import type { ProgramKey } from "@/lib/transfer-partners/programs";
import type { AwardPrice } from "./book";
import {
  accorValue, cheapestMove, coveredTrips, nightsCharged, planTrip, pointsNeeded, programSources, topUp,
  type Source, type Wallet,
} from "./plan";

// Made-up balances throughout: this repo is public.
const DEC = new Date("2026-12-28T06:00:00Z");
const JAN = new Date(AXIS_TRANSFER_CUTOVER);
const card = (id: string, product: string, balance: number | null, at = DEC): Source =>
  ({ id, name: id, unit: "points", balance, spec: transferSpecFor(product, at)! });
const magnus = (b: number | null, at = DEC) => card("Magnus", "axis_magnus_burgundy", b, at);
const infinia = (b: number | null) => card("Infinia", "hdfc_infinia", b);
const premier = (b: number | null) => card("Premier", "hsbc_premier", b);

const price = (over: Partial<AwardPrice>): AwardPrice => ({
  kind: "flight", place: "BLR>SIN", style: "luxury", program: "krisflyer", title: "Singapore Airlines", detail: "Business, nonstop",
  stops: 0, points: 45000, cash: 6000, currency: "INR", moves: false, source_url: "https://example.com", checked_on: "2026-12-27", ...over,
});

describe("fewest points that land a number of miles", () => {
  it("is exact against brute force for every card, partner and awkward amount", () => {
    for (const product of ["axis_magnus_burgundy", "hdfc_infinia", "hsbc_premier"]) {
      const spec = transferSpecFor(product, DEC)!;
      for (const target of ["krisflyer", "qatar_avios", "ba_avios", "marriott", "hilton"] as ProgramKey[]) {
        for (const path of pathsTo(spec, target)) {
          for (const units of [1, 299, 1000, 3801, 7999]) {
            // Marriott sends nothing on to an airline below 3,000 points.
            const stuck = (n: number) => path.hops.length > 1 && path.hops[0].program === "marriott"
              && convertAlong(n, { ...path, hops: path.hops.slice(0, 1) }, spec) < 3000;
            let brute = 1;
            while (convertAlong(brute, path, spec) < units || stuck(brute)) brute++;
            expect(pointsNeeded(path, units, spec), `${product} ${target} ${units}`).toBe(brute);
          }
        }
      }
    }
  });

  it("refuses amounts that aren't a whole number of miles", () => {
    const path = pathsTo(transferSpecFor("hdfc_infinia", DEC)!, "krisflyer")[0];
    for (const bad of [0, -1, 1.5, NaN, Infinity]) expect(pointsNeeded(path, bad)).toBeNull();
  });

  it("never sends fewer than Marriott's 3,000 minimum into a dead end", () => {
    for (const [program, need] of [["aadvantage", 500], ["virgin", 300]] as const) {
      const t = topUp(program, need, 0, [premier(50000)]);
      expect(t.short).toBe(0);
      for (const m of t.moves) expect(m.points).toBeGreaterThanOrEqual(3000);
      expect(topUp(program, need, 0, [premier(2999)])).toMatchObject({ moves: [], short: need });
    }
  });

  it("applies Miles & More's 3,000-mile minimum", () => {
    expect(cheapestMove(magnus(1), "miles_and_more", 100)?.points).toBe(3750);
    expect(cheapestMove(magnus(1), "krisflyer", 100)?.points).toBe(300);
  });

  it("goes through Finnair when that beats the card's own British Airways rate", () => {
    const m = cheapestMove(infinia(1), "ba_avios", 38500)!;
    expect(m.points).toBe(39000);
    expect(m.hops.map((h) => h.program)).toEqual(["finnair", "ba_avios"]);
    // Finnair can't send to Qatar, so that one needs a third step.
    expect(cheapestMove(infinia(1), "qatar_avios", 1000)!.hops.map((h) => h.program)).toEqual(["finnair", "ba_avios", "qatar_avios"]);
  });
});

describe("a cap the bank counts per customer", () => {
  const two = (a: number, b: number) => [card("M1", "axis_magnus_burgundy", a), card("M2", "axis_magnus_burgundy", b)];
  it("is shared by two cards of the same kind", () => {
    // 2,00,000 points a year at 5:4 is 1,60,000 miles, however many cards.
    expect(topUp("krisflyer", 300000, 0, two(250000, 250000))).toMatchObject({ moves: [], short: 140000 });
    const t = topUp("krisflyer", 150000, 0, two(120000, 120000));
    expect(t.short).toBe(0);
    expect(t.moves.reduce((n, m) => n + m.points, 0)).toBeLessThanOrEqual(200000);
  });

  it("doesn't stop another bank's card making up the rest", () => {
    const t = topUp("krisflyer", 200000, 0, [...two(250000, 0), infinia(100000)]);
    expect(t.short).toBe(0);
    expect(t.moves.map((m) => m.source.name).sort()).toEqual(["Infinia", "M1"]);
  });
});

describe("what to move", () => {
  it("moves nothing when the miles are already there, to the exact mile", () => {
    expect(topUp("krisflyer", 45000, 45000, [infinia(500000)])).toMatchObject({ gap: 0, moves: [], short: 0 });
    expect(topUp("krisflyer", 45000, 44999, [infinia(500000)]).moves[0]).toMatchObject({ points: 1000, lands: 1000 });
  });

  it("picks the card that spends fewest points among those that can pay", () => {
    const t = topUp("krisflyer", 45000, null, [magnus(900000), infinia(300000)]);
    expect(t.moves.map((m) => [m.source.id, m.points])).toEqual([["Infinia", 45000]]);
    expect(topUp("krisflyer", 45000, null, [magnus(900000), infinia(44999)]).moves.map((m) => [m.source.id, m.points]))
      .toEqual([["Magnus", 56250]]);
  });

  it("never spends a balance nobody has saved, but says the card could do it for less", () => {
    const t = topUp("jal", 40000, 0, [magnus(900000), premier(null)]);
    expect(t.moves.map((m) => m.source.id)).toEqual(["Magnus"]);
    expect(t.maybe).toMatchObject({ source: { id: "Premier" }, points: 40000 });
    expect(topUp("jal", 40000, 0, [premier(null)])).toMatchObject({ moves: [], short: 40000, wanted: { points: 40000 } });
  });

  it("combines cards when no single one is enough, best rate first", () => {
    const t = topUp("krisflyer", 45000, 0, [magnus(40000), infinia(20000)]);
    expect(t.moves.map((m) => [m.source.id, m.points, m.lands])).toEqual([["Infinia", 20000, 20000], ["Magnus", 31250, 25000]]);
    expect(t.short).toBe(0);
  });

  it("says how far short you are and moves nothing when balances don't stretch", () => {
    const t = topUp("krisflyer", 45000, 1000, [magnus(10000), infinia(20500)]);
    expect(t.moves).toEqual([]);
    expect(t.short).toBe(44000 - 20000 - 8000);
    expect(t.wanted).toMatchObject({ source: { id: "Infinia" }, points: 44000 });
  });

  it("respects the bank's cap: Axis allows 2,00,000 a year to Group A", () => {
    const four = 45000 * 4;
    expect(topUp("krisflyer", four, 0, [magnus(900000)])).toMatchObject({ moves: [], short: 20000, wanted: { points: 225000, over: { points: 200000, per: "year" } } });
    const both = topUp("krisflyer", four, 0, [magnus(900000), infinia(100000)]);
    expect(both.short).toBe(0);
    expect(both.moves.every((m) => m.points <= 200000)).toBe(true);
    expect(topUp("miles_and_more", 200001, 0, [magnus(9000000)]).short).toBe(1);
  });

  it("reports a programme none of the cards reach", () => {

    expect(topUp("virgin", 1000, null, [card("Emeralde", "icici_emeralde_private_metal", 90000)])).toMatchObject({ wanted: null, short: 1000 });
  });

  it("can move Marriott points and Avios you hold, never a programme into itself", () => {
    const sources = programSources({ marriott: 60000, qatar_avios: 5000, krisflyer: 9000 });
    expect(sources.map((s) => s.program)).toEqual(["marriott", "qatar_avios"]);
    expect(topUp("krisflyer", 25000, 0, sources).moves[0]).toMatchObject({ points: 60000, lands: 25000 });
    expect(topUp("ba_avios", 5000, 0, sources).moves[0]).toMatchObject({ points: 5000 });
    expect(topUp("marriott", 70000, 60000, sources).moves).toEqual([]);
  });
});

describe("whole trips", () => {
  const wallet = (over: Partial<Wallet> = {}): Wallet => ({ held: { krisflyer: 100000 }, sources: [infinia(200000), magnus(900000)], ...over });

  it("puts a nonstop you already hold miles for ahead of a cheaper trip with a stop", () => {
    const options = planTrip([
      price({ program: "air_india", title: "Air India", detail: "Via Chennai", stops: 1, points: 13500 }), price({}),
    ], 1, wallet({ held: { krisflyer: 100000, air_india: 50000 } }));
    expect(options.map((o) => o.price.program)).toEqual(["krisflyer", "air_india"]);
  });

  it("multiplies miles and taxes by travellers, and rejects a nonsense count", () => {
    expect(planTrip([price({})], 3, wallet())[0]).toMatchObject({ total: 135000, cash: 18000, topUp: { gap: 35000 } });
    for (const bad of [0, -1, 1.5, NaN]) expect(planTrip([price({})], bad, wallet())).toEqual([]);
  });

  it("ranks trips you can't cover last, and unreachable ones after those", () => {
    const ids = planTrip([
      price({ program: "virgin", points: 1000 }), price({ program: "jal", points: 40000 }), price({ program: "miles_and_more", points: 90000 }),
    ], 1, wallet({ held: {}, sources: [magnus(120000), premier(null)] })).map((o) => o.price.program);
    expect(ids).toEqual(["jal", "miles_and_more", "virgin"]);
    const short = planTrip([price({ program: "virgin", points: 1000 }), price({ program: "jal", points: 40000 })], 1,
      wallet({ held: {}, sources: [magnus(100)] })).map((o) => o.price.program);
    expect(short).toEqual(["jal", "virgin"]);
  });

  it("shows what the same move costs from 1 January, only when it costs more", () => {
    const w = wallet({ held: {}, sources: [magnus(900000)], later: [magnus(900000, JAN)] });
    expect(planTrip([price({ points: 45000 })], 1, w)[0]).toMatchObject({ topUp: { moves: [{ points: 56250 }] }, later: 112500 });
    expect(planTrip([price({})], 1, wallet({ held: {}, later: [infinia(200000)], sources: [infinia(200000)] }))[0].later).toBeNull();
  });

  it("gives Marriott's fifth night free, Hilton's only with status, nobody else's", () => {
    expect([1, 4, 5, 9, 10].map((n) => nightsCharged("marriott", n))).toEqual([1, 4, 4, 8, 8]);
    expect(nightsCharged("hilton", 5)).toBe(5);
    expect(nightsCharged("hilton", 5, true)).toBe(4);
    expect(nightsCharged("ihg", 5, true)).toBe(5);
  });

  it("ranks covered hotels by the cash each point replaces, keeping one night's cash price", () => {
    const hotel = (title: string, points: number, cash: number) => price({ kind: "hotel", place: "SIN", program: "marriott", title, points, cash, currency: "USD", stops: null });
    const options = planTrip([hotel("Dear", 62000, 355), hotel("Best", 50000, 394)], 3, wallet({ held: { marriott: 500000 } }));
    expect(options.map((o) => [o.price.title, o.total, o.cash])).toEqual([["Best", 150000, 394], ["Dear", 186000, 355]]);
  });

  it("lists only trips the saved miles fully cover, one per programme and destination", () => {
    const book = [price({}), price({ place: "BLR>HAN", points: 47500, stops: 1 }), price({ place: "DEL>MLE", program: "air_india", points: 40000 }),
      price({ place: "MAA>SIN", program: "air_india", points: 50000 }), price({ place: "BLR>TYO", program: "jal", points: 40000 })];
    const trips = coveredTrips(book, "luxury", wallet({ held: { krisflyer: 100000, air_india: 50000, jal: 39999 } }), "BLR");
    expect(trips.map((o) => o.price.place)).toEqual(["BLR>SIN", "DEL>MLE"]);
    expect(coveredTrips(book, "economy", wallet(), "BLR")).toEqual([]);
  });

  it("shows one seat once when several Avios clubs sell it at the same price", () => {
    const seat = (program: ProgramKey, over: Partial<AwardPrice> = {}) => price({ program, title: "Malaysia Airlines", stops: 1, points: 38500, ...over });
    const w = wallet({ held: { qatar_avios: 40000 } });
    const options = planTrip([seat("ba_avios"), seat("qatar_avios"), seat("finnair"), seat("ba_avios", { title: "British Airways" })], 1, w);
    expect(options.map((o) => [o.price.program, o.price.title])).toEqual([["qatar_avios", "Malaysia Airlines"], ["ba_avios", "British Airways"]]);
  });

  it("values Accor points in whole blocks of 2,000", () => {
    expect([0, 1999, 2000, 5999, NaN, -2000].map(accorValue)).toEqual([0, 0, 40, 80, 0, 0]);
  });
});
