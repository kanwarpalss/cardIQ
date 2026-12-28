import { describe, expect, it } from "vitest";
import { checkPrice, checkPrices, readPage, statesNumber, type Pages } from "./evidence";

const TODAY = "2026-12-28";
const FLIGHT = { kind: "flight" as const, place: "BLR>SIN", today: TODAY };
const HOTEL = { kind: "hotel" as const, place: "SIN", today: TODAY };
const page = (body: string, title = "Bangalore to Singapore on points", key = "example.com/r"): Pages => new Map([[key, readPage(title, body)]]);

// Shaped like the real route pages: links and pictures sit inside the row.
const ROUTE = page(`# Award flights
| Programme | Lowest | Stops | Airlines |
| --- | --- | --- | --- |
| [![](https://img.example.com/ua.png)United MileagePlus](https://www.example.com/ua) | 22,500 pts + $26.86 | Nonstop | ![](https://img.example.com/ai.png)AI (Air India (AI))SQ (Singapore Airlines (SQ)) |
| [Avios (BA / Qatar / Finnair), economy](#avios) | 19,000 | Verified | Malaysia Airlines |
| Avianca LifeMiles, economy | about 20,000 | Estimate | Star Alliance airlines |
| Singapore Airlines KrisFlyer, business | 1,45,000 | Verified | ₹6,000 |`);
const flight = (over: object = {}) => ({ program: "united", title: "Air India, Singapore Airlines", via: null, style: "economy", stops: 0, points: 22500,
  cash: 26.86, currency: "INR", source_url: "https://www.example.com/r", evidence: "United MileagePlus | 22,500 pts + $26.86 | Nonstop | AI (Air India (AI)), SQ", ...over });

const STAYS = page(`| Rank | Hotel | Programme | Cash | Points | Value |
|---|---|---|---|---|---|
| 13 | The St. Regis Singapore, Singapore, St Regis | Marriott Bonvoy | $352 | 61,000 | 0.58¢ |
| 17 | The Ritz-Carlton, Millenia Singapore, Ritz-Carlton | Marriott Bonvoy | $455 | 90,000 | 0.51¢ |

### 4. voco Orchard Singapore

${"A calm hotel near the shops. ".repeat(30)}

Rates start at S$217 or 39,000 IHG One Rewards points per night.

### 5. JW Marriott Hotel Singapore South Beach

Rates start at S$480 or 62,000 Marriott Bonvoy points per night.`, "Singapore hotels on points", "example.com/h");
const hotel = (over: object = {}) => ({ program: "marriott", title: "The Ritz-Carlton, Millenia Singapore", via: null, style: "luxury", stops: null, points: 90000,
  cash: 455, currency: "SGD", source_url: "https://example.com/h/", evidence: "The Ritz-Carlton, Millenia Singapore, Ritz-Carlton | Marriott Bonvoy | $455 | 90,000", ...over });

const reason = (r: ReturnType<typeof checkPrice>) => ("reason" in r ? r.reason : `kept ${r.price.points}`);

describe("does the page state this number", () => {
  it.each([["45,000 miles", 45000], ["45000", 45000], ["45 000 miles", 45000], ["from 45k", 45000], ["37.5K miles", 37500], ["$455 90,000", 90000], ["1,10,000 points", 110000], ["1,500 points", 1500], ["800 pts", 800], ["~40,000-60,000", 40000]])
  ("%s says %d", (text, n) => expect(statesNumber(text, n)).toBe(true));
  it.each([["145,000 miles", 45000], ["145 000 miles", 45000], ["45,000,000", 45000], ["45,0001", 45000], ["145k", 45000], ["45 km", 45000], ["4,500", 45000], ["1.45,000", 45000], ["1,45,000", 45000], ["", 45000],
    ["₹1,500 plus miles", 1500], ["Rs. 1,500", 1500], ["USD 1,500", 1500], ["S$ 1,500", 1500]])
  ("%s does not say %d", (text, n) => expect(statesNumber(text, n)).toBe(false));
});

describe("only prices the page backs up are kept", () => {
  it("keeps a row whose link and picture sit between the name and the price", () => {
    // The page says $, so the claimed INR is ignored.
    expect(checkPrice(flight(), FLIGHT, ROUTE)).toMatchObject({ price: { program: "united", points: 22500, detail: "Economy, nonstop", cash: 27, currency: "USD", moves: true, checked_on: TODAY } });
  });

  it("keeps a shared Avios price for each club it names, and no other", () => {
    const avios = { title: "Malaysia Airlines", stops: 1, via: "Kuala Lumpur", points: 19000, evidence: "Avios (BA / Qatar / Finnair), economy | 19,000 | Verified" };
    for (const program of ["ba_avios", "qatar_avios", "finnair"]) expect(checkPrice(flight({ ...avios, program }), FLIGHT, ROUTE)).toMatchObject({ price: { detail: "Economy, via Kuala Lumpur" } });
    for (const program of ["united", "iberia"]) expect(reason(checkPrice(flight({ ...avios, program }), FLIGHT, ROUTE))).toMatch(/another programme/);
  });

  it.each([
    ["a page that was never opened", { source_url: "https://example.com/other" }, /never opened/],
    ["a made-up address", { source_url: "not a url" }, /never opened/],
    ["words that aren't there", { evidence: "United MileagePlus 22,500 miles each way, confirmed" }, /aren't on the page/],
    ["words that don't hold the number", { points: 23500 }, /aren't on the page|don't say/],
    ["a bare number with no context", { evidence: "22,500" }, /only a number/],
    ["another programme's row", { program: "krisflyer" }, /another programme/],
    ["an estimate", { program: "lifemiles", points: 20000, evidence: "Avianca LifeMiles, economy | about 20,000" }, /estimate/],
    ["the wrong cabin", { program: "ba_avios", points: 19000, style: "luxury", evidence: "Avios (BA / Qatar / Finnair), economy | 19,000" }, /other cabin/],
    ["part of a bigger number", { program: "krisflyer", points: 45000, style: "luxury", evidence: "Singapore Airlines KrisFlyer, business | 1,45,000" }, /don't say 45000/],
    ["an unknown programme", { program: "delta" }, /catalogue/],
    ["an inherited key", { program: "constructor" }, /catalogue/],
    ["a hotel programme on a flight", { program: "hilton" }, /wrong kind/],
    ["points as text", { points: "22500" }, /range/],
    ["zero, fractions and absurd amounts", { points: 0 }, /range/],
    ["no name", { title: " " }, /no name/],
    ["no cabin", { style: "first" }, /no style/],
  ])("drops %s", (_what, over, why) => expect(reason(checkPrice(flight(over), FLIGHT, ROUTE))).toMatch(why));

  it("reads the hotel table that first tripped it: a cash price right before the points", () => {
    expect(checkPrice(hotel(), HOTEL, STAYS)).toMatchObject({ price: { points: 90000, cash: 455, currency: "USD", detail: "", stops: null } });
  });

  it("won't pin one hotel's price on another further up the page", () => {
    const said = { program: "ihg", points: 39000, cash: 217, evidence: "Rates start at S$217 or 39,000 IHG One Rewards points per night." };
    expect(reason(checkPrice(hotel({ ...said, title: "InterContinental Singapore" }), HOTEL, STAYS))).toMatch(/isn't next to its price/);
    expect(checkPrice(hotel({ ...said, title: "voco Orchard Singapore, an IHG Hotel" }), HOTEL, STAYS)).toMatchObject({ price: { title: "voco Orchard Singapore", currency: "SGD" } });
    // Its own section starts after voco's price, so voco can't take it.
    const next = { points: 62000, evidence: "or 62,000 Marriott Bonvoy points per night" };
    expect(reason(checkPrice(hotel({ ...next, title: "voco Orchard Singapore" }), HOTEL, STAYS))).toMatch(/isn't next to its price/);
    expect(checkPrice(hotel({ ...next, title: "JW Marriott Singapore South Beach" }), HOTEL, STAYS)).toHaveProperty("price");
  });

  it("drops only the cash when the same row doesn't state it", () => {
    for (const cash of [999, 352]) expect(checkPrice(hotel({ cash }), HOTEL, STAYS)).toMatchObject({ price: { cash: null, currency: null } });
  });

  it("survives any shape of junk", () => {
    for (const raw of [null, undefined, 7, "x", [], {}, { prices: null }, { prices: "all" }, { prices: [null, 3, {}] }]) {
      expect(checkPrices(raw, FLIGHT, ROUTE).prices).toEqual([]);
    }
  });

  it("keeps the lowest of repeats, and neither cabin when business is no dearer than economy", () => {
    const pages = page("KrisFlyer economy 50,000 miles.\nKrisFlyer business 50,000 miles.\nAeroplan economy 25,000 points.\nAeroplan economy 30,000 points.");
    const item = (program: string, style: string, points: number, evidence: string) => flight({ program, style, points, evidence });
    const r = checkPrices({ prices: [
      item("krisflyer", "economy", 50000, "KrisFlyer economy 50,000 miles"), item("krisflyer", "luxury", 50000, "KrisFlyer business 50,000 miles"),
      item("aeroplan", "economy", 30000, "Aeroplan economy 30,000 points"), item("aeroplan", "economy", 25000, "Aeroplan economy 25,000 points"),
    ] }, FLIGHT, pages);
    expect(r.prices.map((p) => [p.program, p.points])).toEqual([["aeroplan", 25000]]);
    expect(r.rejected).toEqual([expect.stringMatching(/no dearer than economy/)]);
  });
});

// Each of these was accepted by the first version of the checker.
describe("a quote must not vouch for the wrong price", () => {
  const run = (body: string, over: object, where: Parameters<typeof checkPrice>[1] = FLIGHT, title?: string) =>
    checkPrice(flight({ program: "krisflyer", style: "luxury", points: 45000, cash: null, ...over }), where, page(body, title));

  it.each<[string, string, object]>([
    ["cut from 145,000", "It costs 145,000 miles for KrisFlyer business", { evidence: "45,000 miles for KrisFlyer business" }],
    ["cut from 45,000", "KrisFlyer: 45,000 miles in business", { points: 5000, evidence: "5,000 miles in business" }],
    ["stitched across rows", "| KrisFlyer | business | 92,000 |\n| Aeroplan | business | 45,000 |", { evidence: "KrisFlyer | business | 45,000" }],
    ["JAL's price", "KrisFlyer business 92,000, JAL business 40,000", { points: 40000, evidence: "KrisFlyer business 92,000, JAL business 40,000" }],
    ["Aeroplan's under Avios", "BA 50,000 Avios; Aeroplan business 25,000", { program: "ba_avios", points: 25000, evidence: "BA 50,000 Avios; Aeroplan business 25,000" }],
    ["45k wording", "KrisFlyer business 45k, Aeroplan business 60k", { program: "aeroplan", evidence: "KrisFlyer business 45k, Aeroplan business 60k" }],
    ["lakh wording", "KrisFlyer business 1,10,000, Aeroplan business 1,60,000", { program: "aeroplan", points: 110000, evidence: "KrisFlyer business 1,10,000, Aeroplan business 1,60,000" }],
    ["taxes as points", "KrisFlyer business taxes ₹1,500 plus miles", { points: 1500, evidence: "KrisFlyer business taxes ₹1,500" }],
    ["an estimate trimmed off", "| KrisFlyer business | about 45,000 | Estimate |", { evidence: "KrisFlyer business | about 45,000" }],
    ["a return total", "KrisFlyer business return 90,000", { points: 90000, evidence: "KrisFlyer business return 90,000" }],
    ["a return total trimmed off", "KrisFlyer business 90,000 round trip", { points: 90000, evidence: "KrisFlyer business 90,000" }],
    ["the airline flown, not whose miles", "| Aeroplan | Singapore Airlines | business | 45,000 |", { evidence: "Singapore Airlines | business | 45,000" }],
    ["another route on the same page", "KrisFlyer business: Bangalore to London 45,000", { evidence: "Bangalore to London 45,000" }],
  ])("drops %s", (_n, body, over) => expect(run(body, over)).toHaveProperty("reason"));

  it("drops prices from a page about another city, even in the same country", () => {
    const said = { evidence: "KrisFlyer business 45,000" };
    expect(run("Delhi to Singapore. KrisFlyer business 45,000", said, FLIGHT, "Delhi to Singapore")).toHaveProperty("reason");
    expect(run("Bengaluru to Mumbai, India. KrisFlyer business 45,000", said, { ...FLIGHT, place: "BLR>DEL" }, "Flights in India")).toHaveProperty("reason");
    expect(run("KrisFlyer business 45,000", said)).toHaveProperty("price");
  });

  it("never gives a hotel the row above or below it", () => {
    const ritz = { program: "marriott", title: "The Ritz-Carlton Millenia", points: 61000 };
    const rows = ["| The St. Regis Singapore | Marriott Bonvoy | 61,000 |", "| The Ritz-Carlton Millenia | Marriott Bonvoy | 90,000 |"];
    for (const body of [rows.join("\n"), [...rows].reverse().join("\n")]) {
      for (const evidence of ["Marriott Bonvoy | 61,000", "The Ritz-Carlton Millenia | Marriott Bonvoy | 61,000"]) expect(run(body, { ...ritz, evidence }, HOTEL)).toHaveProperty("reason");
      expect(run(body, { ...ritz, points: 90000, evidence: "The Ritz-Carlton Millenia | Marriott Bonvoy | 90,000" }, HOTEL)).toHaveProperty("price");
    }
    expect(run("### The Ritz-Carlton Millenia\nFrom 61,000 IHG points a night", { ...ritz, evidence: "From 61,000 IHG points" }, HOTEL)).toHaveProperty("reason");
  });

  it("keeps only cash the page states", () => {
    expect(run("KrisFlyer business | 45,000 miles | taxes vary", { cash: 900, evidence: "KrisFlyer business | 45,000 miles | £900" })).toMatchObject({ price: { cash: null } });
  });
});

describe("a chart with one column per cabin and one row per route", () => {
  const CHART = `| Route | Economy | Premium Economy | Business |
|---|---|---|---|
| Delhi (DEL) → Bengaluru (BLR) | 7,000 | 14,000 | 25,000 |
| Delhi (DEL) → London (LHR) | 35,000 | 85,000 | 1,00,000 |`;
  const ask = (style: string, points: number, place = "BLR>DEL", row = "Delhi (DEL) → Bengaluru (BLR)") => checkPrice(
    flight({ program: "air_india", title: "Air India", style, points, cash: null, evidence: `${row} | ${points === 100000 ? "1,00,000" : points.toLocaleString("en-US")}` }),
    { ...FLIGHT, place }, page(CHART, "Air India Maharaja Club Award Chart"));

  it("takes each cabin from its own column, in either direction", () => {
    expect(ask("economy", 7000)).toHaveProperty("price");
    expect(ask("luxury", 25000)).toHaveProperty("price");
    expect(ask("luxury", 100000, "DEL>LON", "Delhi (DEL) → London (LHR)")).toHaveProperty("price");
  });

  it("drops premium economy, a swapped cabin and another route's row", () => {
    expect(reason(ask("luxury", 14000))).toMatch(/premium economy/);
    expect(reason(ask("luxury", 7000))).toMatch(/other cabin/);
    expect(reason(ask("economy", 7000, "BLR>LON"))).toMatch(/isn't about Bengaluru to London/);
  });
});
