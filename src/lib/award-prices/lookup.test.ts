import { describe, expect, it, vi } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import { checkPrice, checkPrices, collectPages, costOf, flightPages, hotelPages, lookUpPrices, plainText, statesNumber, type Pages } from "./lookup";

const TODAY = "2026-12-28";
const FLIGHT = { kind: "flight" as const, place: "BLR>SIN", today: TODAY };
const HOTEL = { kind: "hotel" as const, place: "SIN", today: TODAY };
const page = (url: string, body: string): Pages => new Map([[url, { title: "A page", text: plainText(body) }]]);

// Shaped like the real route page: links and pictures sit inside the row.
const ROUTE = page("www.example.com/r".replace("www.", ""), `Bangalore (BLR) to Singapore (SIN)
[![](https://img.example.com/ua.png)United MileagePlus](https://www.example.com/ua) 22,500 pts + $26.86 Nonstop AI (Air India (AI)) SQ (Singapore Airlines (SQ))
| Avios (BA / Qatar / Finnair), economy | 19,000 | Verified | Malaysia Airlines |
| Avianca LifeMiles, economy | about 20,000 | Estimate | Star Alliance airlines |
| Singapore Airlines KrisFlyer, business | 1,45,000 | Verified | ₹6,000 |`);
const flight = (over: object = {}) => ({ program: "united", title: "Air India, Singapore Airlines", via: null, style: "economy", stops: 0, points: 22500,
  cash: 26.86, currency: "INR", source_url: "https://www.example.com/r", evidence: "United MileagePlus | 22,500 pts + $26.86 | Nonstop | AI (Air India (AI)), SQ", ...over });

const STAYS = page("example.com/h", `| 13 | The St. Regis Singapore, Singapore, St Regis | Marriott Bonvoy | $352 | 61,000 | 0.58¢ |
| 17 | The Ritz-Carlton, Millenia Singapore, Ritz-Carlton | Marriott Bonvoy | $455 | 90,000 | 0.51¢ |
${"filler words here. ".repeat(200)}
voco Orchard Singapore. Rates start at S$217 or 39,000 IHG One Rewards points per night.`);
const hotel = (over: object = {}) => ({ program: "marriott", title: "The Ritz-Carlton, Millenia Singapore", via: null, style: "luxury", stops: null, points: 90000,
  cash: 455, currency: "SGD", source_url: "https://example.com/h/", evidence: "The Ritz-Carlton, Millenia Singapore, Ritz-Carlton | Marriott Bonvoy | $455 | 90,000", ...over });

const reason = (r: ReturnType<typeof checkPrice>) => ("reason" in r ? r.reason : `kept ${r.price.points}`);

describe("does the page state this number", () => {
  it.each([["45,000 miles", 45000], ["45000", 45000], ["45 000 miles", 45000], ["from 45k", 45000], ["37.5K miles", 37500], ["$455 90,000", 90000], ["1,10,000 points", 110000], ["1,500 points", 1500], ["800 pts", 800]])
  ("%s says %d", (text, n) => expect(statesNumber(text, n)).toBe(true));
  it.each([["145,000 miles", 45000], ["145 000 miles", 45000], ["45,000,000", 45000], ["45,0001", 45000], ["145k", 45000], ["45 km", 45000], ["4,500", 45000], ["1.45,000", 45000], ["1,45,000", 45000], ["", 45000]])
  ("%s does not say %d", (text, n) => expect(statesNumber(text, n)).toBe(false));
});

describe("only prices the page backs up are kept", () => {
  it("keeps a row whose link and picture sit between the name and the price", () => {
    const r = checkPrice(flight(), FLIGHT, ROUTE);
    // The page says $, so the claimed INR is ignored.
    expect(r).toMatchObject({ price: { program: "united", points: 22500, detail: "Economy, nonstop", cash: 27, currency: "USD", moves: true, checked_on: TODAY } });
  });

  it("keeps a shared Avios price for any of the three clubs, and no other", () => {
    const avios = { title: "Malaysia Airlines", stops: 1, via: "Kuala Lumpur", points: 19000, evidence: "Avios (BA / Qatar / Finnair), economy | 19,000 | Verified" };
    for (const program of ["ba_avios", "qatar_avios", "finnair"]) expect(checkPrice(flight({ ...avios, program }), FLIGHT, ROUTE)).toMatchObject({ price: { detail: "Economy, via Kuala Lumpur" } });
    expect(reason(checkPrice(flight({ ...avios, program: "united" }), FLIGHT, ROUTE))).toMatch(/another programme/);
  });

  it.each([
    ["a page that was never opened", { source_url: "https://example.com/other" }, /never opened/],
    ["a made-up address", { source_url: "not a url" }, /never opened/],
    ["words that aren't there", { evidence: "United MileagePlus 22,500 miles each way, confirmed" }, /aren't on the page/],
    ["words that don't hold the number", { points: 23500 }, /aren't on the page|don't say/],
    ["a bare number with no context", { evidence: "22,500" }, /only a number/],
    ["another programme's row", { program: "krisflyer" }, /another programme/],
    ["an estimate", { program: "lifemiles", points: 20000, evidence: "Avianca LifeMiles, economy | about 20,000 | Estimate" }, /estimate/],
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

  it("drops a page about somewhere else", () => {
    expect(reason(checkPrice(flight(), { ...FLIGHT, place: "BLR>LON" }, ROUTE))).toMatch(/never mentions London/);
  });

  it("reads the hotel table that first tripped it: a cash price right before the points", () => {
    expect(checkPrice(hotel(), HOTEL, STAYS)).toMatchObject({ price: { points: 90000, cash: 455, currency: "USD", detail: "", stops: null } });
  });

  it("won't pin one hotel's price on another further up the page", () => {
    expect(reason(checkPrice(hotel({ program: "ihg", title: "InterContinental Singapore", points: 39000, evidence: "Rates start at S$217 or 39,000 IHG One Rewards points per night." }), HOTEL, STAYS)))
      .toMatch(/isn't next to its price/);
    expect(checkPrice(hotel({ program: "ihg", title: "voco Orchard Singapore, an IHG Hotel", points: 39000, cash: 217, evidence: "Rates start at S$217 or 39,000 IHG One Rewards points per night." }), HOTEL, STAYS))
      .toMatchObject({ price: { title: "voco Orchard Singapore", currency: "SGD" } });
  });

  it("drops only the cash when the page doesn't state it", () => {
    expect(checkPrice(hotel({ cash: 999 }), HOTEL, STAYS)).toMatchObject({ price: { cash: null, currency: null } });
  });

  it("survives any shape of junk", () => {
    for (const raw of [null, undefined, 7, "x", [], {}, { prices: null }, { prices: "all" }, { prices: [null, 3, {}] }]) {
      expect(checkPrices(raw, FLIGHT, ROUTE).prices).toEqual([]);
    }
  });

  it("keeps the lowest of repeats, and neither cabin when business is cheaper than economy", () => {
    const text = "Singapore. KrisFlyer economy 50,000 miles. KrisFlyer business 20,000 miles. Aeroplan economy 25,000 points. Aeroplan economy 30,000 points.";
    const pages = page("example.com/r", text);
    const item = (program: string, style: string, points: number, evidence: string) => flight({ program, style, points, evidence });
    const r = checkPrices({ prices: [
      item("krisflyer", "economy", 50000, "KrisFlyer economy 50,000 miles"), item("krisflyer", "luxury", 20000, "KrisFlyer business 20,000 miles"),
      item("aeroplan", "economy", 30000, "Aeroplan economy 30,000 points"), item("aeroplan", "economy", 25000, "Aeroplan economy 25,000 points"),
    ] }, FLIGHT, pages);
    expect(r.prices.map((p) => [p.program, p.points])).toEqual([["aeroplan", 25000]]);
    expect(r.rejected).toEqual([expect.stringMatching(/business came out cheaper/)]);
  });
});

describe("pages", () => {
  const fetched = (url: string, data: string, type = "text") => ({ type: "web_fetch_tool_result", content: { type: "web_fetch_result", url, content: { title: "T", source: { type, data } } } });

  it("also files a page under the official address it gives itself", async () => {
    const pages: Pages = new Map();
    await collectPages([fetched("https://example.com/a/november", "---\ncanonical: https://www.example.com/a/january\n---\nText")], pages, async () => "");
    expect([...pages.keys()]).toEqual(["example.com/a/november", "example.com/a/january"]);
  });

  it("reads PDFs, and ignores failed fetches and PDFs it can't read", async () => {
    const pages: Pages = new Map();
    await collectPages([
      fetched("https://example.com/chart.pdf", Buffer.from("x").toString("base64"), "base64"),
      { type: "web_fetch_tool_result", content: { type: "web_fetch_tool_result_error", error_code: "url_not_accessible" } },
      { type: "text" }, fetched("javascript:alert(1)", "bad"),
    ], pages, async () => "Zone 1 45,000");
    expect([...pages]).toEqual([["example.com/chart.pdf", { title: "T", text: "zone 1 45,000" }]]);
    await expect(collectPages([fetched("https://example.com/broken.pdf", "eA==", "base64")], pages, async () => { throw new Error("bad pdf"); })).resolves.toBeUndefined();
    expect(pages.size).toBe(1);
  });

  it("points at one page per route, using the main airport for big cities", () => {
    expect(flightPages("BLR", "LON")).toEqual([
      "https://travelwith.cc/routes/blr-lhr", "https://seats.aero/flights/BLR-LHR",
      "https://www.awardtool.com/award-flights/bangalore-blr-to-london-lhr", "https://captaintorch.in/guide/airlines/maharaja-club"]);
    expect(flightPages("SIN", "TYO").at(-1)).toMatch(/singapore-sin-to-tokyo-hnd$/);
    expect(flightPages("BLR", "coonoor")).toEqual([]);
    expect(hotelPages("Hong Kong", "2027-01-05")[0]).toBe("https://www.gondola.ai/deals/hong-kong/january-2027");
  });
});

describe("the look-up itself", () => {
  const usage = { input_tokens: 1000, output_tokens: 100 };
  const client = (...replies: object[]) => {
    const create = vi.fn();
    for (const r of replies) create.mockResolvedValueOnce({ usage, content: [], ...r });
    return { create, client: { messages: { create } } as unknown as Anthropic };
  };
  const opened = { type: "web_fetch_tool_result", content: { type: "web_fetch_result", url: "https://example.com/r", content: { title: "T", source: { type: "text", data: "To Singapore: United MileagePlus 22,500 pts nonstop" } } } };
  const save = { type: "tool_use", name: "save_prices", input: { prices: [flight({ evidence: "United MileagePlus 22,500 pts" })] } };

  it("carries on after a pause, sending the paused turn back untouched", async () => {
    const paused = [opened];
    const c = client({ stop_reason: "pause_turn", content: paused }, { stop_reason: "tool_use", content: [save] });
    const r = await lookUpPrices(c.client, FLIGHT);
    expect(r.prices.map((p) => p.points)).toEqual([22500]);
    expect(c.create.mock.calls[1][0].messages.at(-1)).toEqual({ role: "assistant", content: paused });
    expect(r.costUsd).toBeCloseTo(2 * costOf("claude-haiku-5-5", usage), 8);
  });

  it.each([["refusal", /declined/], ["max_tokens", /cut off/], ["end_turn", /without giving/], ["tool_use", /without giving/]])
  ("fails out loud on %s instead of reporting no prices", async (stop_reason, why) => {
    await expect(lookUpPrices(client({ stop_reason }).client, FLIGHT)).rejects.toThrow(why);
  });

  it("gives up after several pauses, and still reports what it cost", async () => {
    const c = client(...Array.from({ length: 9 }, () => ({ stop_reason: "pause_turn" })));
    await expect(lookUpPrices(c.client, FLIGHT)).rejects.toMatchObject({ costUsd: expect.any(Number) });
    expect(c.create).toHaveBeenCalledTimes(6);
  });

  it("sends only public names: no balance, card or account detail", async () => {
    const c = client({ stop_reason: "tool_use", content: [save] });
    await lookUpPrices(c.client, FLIGHT);
    expect(JSON.stringify(c.create.mock.calls[0][0])).not.toMatch(/balance|magnus|infinia|premier|emeralde|@|last4|card number/i);
  });

  it("prices searches and the dearer tier for very long reads", () => {
    expect(costOf("claude-haiku-5-5", { input_tokens: 1e5, output_tokens: 1000, server_tool_use: { web_search_requests: 2 } })).toBeCloseTo(0.0305, 6);
    expect(costOf("claude-haiku-5-5", { input_tokens: 2e5 })).toBeCloseTo(0.1, 6);
    expect(() => costOf("mystery-model", {})).toThrow(/No price saved/);
  });
});
