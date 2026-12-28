import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { AwardPrice } from "@/lib/award-prices/book";
import type { LoyaltyRow, RewardBalanceRow } from "@/lib/perks";
import { planWallet, pointsCards } from "@/lib/points/wallet";
import type { ProgramKey } from "@/lib/transfer-partners/programs";
import Plan, { type PlanProps } from "./Plan";
import type { CheckState } from "./usePriceCheck";

// Made-up cards, balances and prices.
const NOW = new Date("2026-12-28T06:00:00Z");
const balance = (card_id: string, amount: number): RewardBalanceRow => ({ id: card_id, card_id, program: "x", balance: amount, as_of: "2026-12-15", points_expire_on: null, notes: null, created_at: "2026-12-15T00:00:00Z" });
const account = (program_name: string, points_balance: number, extra: Partial<LoyaltyRow> = {}): LoyaltyRow => ({
  id: program_name, program_name, program_type: "airline", member_id: null, tier: null, tier_expires_on: null, points_balance, points_expire_on: null, linked_card: null, notes: null, updated_at: "2026-12-01T00:00:00Z", ...extra });
const DATA = {
  cards: [["m", "axis_magnus_burgundy"], ["i", "hdfc_infinia"], ["h", "hsbc_premier"]].map(([id, product_key]) => ({ id, product_key, nickname: null, last4: "1111" })),
  rewards: [balance("m", 500000), balance("i", 150000)],
  loyalty: [account("KrisFlyer", 60000), account("Marriott Bonvoy", 160000, { program_type: "hotel" }), account("Accor ALL", 5000, { program_type: "hotel" })],
};
const WALLET = planWallet(DATA, pointsCards(DATA, NOW), [], NOW);

const flight = (program: ProgramKey, title: string, points: number, extra: Partial<AwardPrice> = {}): AwardPrice => ({
  kind: "flight", place: "BLR>SIN", style: "luxury", program, title, detail: "Business, nonstop", stops: 0, points, cash: 6000, currency: "INR", moves: false, source_url: "https://example.com/a", checked_on: "2026-12-27", ...extra });
const hotel = (program: ProgramKey, title: string, points: number, extra: Partial<AwardPrice> = {}): AwardPrice => ({
  kind: "hotel", place: "SIN", style: "luxury", program, title, detail: "", stops: null, points, cash: 394, currency: "USD", moves: true, source_url: "https://example.com/b", checked_on: "2026-12-28", ...extra });
const BOOK = [
  flight("krisflyer", "Singapore Airlines", 45000), flight("miles_and_more", "Lufthansa partner", 37500), flight("ba_avios", "Malaysia Airlines", 38500, { detail: "Business, via Kuala Lumpur", stops: 1 }),
  flight("eva", "EVA Air", 40000, { checked_on: "2026-12-20" }), flight("jal", "Japan Airlines", 900000),
  hotel("marriott", "Made-up Palace", 50000), hotel("hilton", "Made-up Towers", 60000), hotel("ihg", "Made-up Inn", 30000, { currency: "SGD" }),
];

// What the browser remembers. One seat keeps the sums below easy to check.
let seats: number | null = 1;
vi.stubGlobal("window", globalThis);
vi.stubGlobal("localStorage", { getItem: (k: string) => (k === "cardiq-points:travellers" && seats != null ? String(seats) : null), setItem: () => {} });

const render = (over: Partial<PlanProps> = {}, state: CheckState = { status: "idle" }) => renderToStaticMarkup(createElement(Plan, {
  book: BOOK, wallet: WALLET, now: NOW, trip: null, onTrip: () => {}, only: null, onOnly: () => {}, home: "BLR", setHome: () => {},
  check: { stateOf: () => state, start: () => {} }, health: { ok: true, text: "Prices that move are checked again every month." }, offers: {}, ...over }));
const text = (html: string) => html.replace(/<datalist.*?<\/datalist>/g, " ").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const FLY = { kind: "flight", from: "BLR", to: "SIN" } as const, STAY = { kind: "hotel", place: "SIN" } as const;
const rowsOf = (html: string) => html.split(/(?=<button type="button" class="row (?:fly|stay|idea)")/).slice(1).map((r) => text(r.split("</button>")[0]));

describe("the start page", () => {
  it("opens with the two ways in and nothing to work out", () => {
    const t = text(render());
    expect(t).toMatch(/^Where to\? Economy Luxury Fly a route .* See ways to fly Stay at a destination .* See places to stay Already covered by your points/);
  });
  it("lists only trips his miles already cover, with what he has", () => {
    expect(rowsOf(render())).toEqual([
      "Bengaluru to Singapore Singapore Airlines, business, nonstop KrisFlyer 45,000 60,000",
      "Singapore, 3 nights Made-up Palace Marriott 1,50,000 1,60,000",
    ]);
  });
  it("plans for three seats until he picks another number", () => {
    seats = null;
    try {
      // 60,000 miles cover one 45,000 seat, not three, so only the hotel is covered.
      expect(rowsOf(render())).toEqual(["Singapore, 3 nights Made-up Palace Marriott 1,50,000 1,60,000"]);
      expect(rowsOf(render({ book: [flight("krisflyer", "Singapore Airlines", 20000)] }))).toEqual(["Bengaluru to Singapore, 3 seats Singapore Airlines, business, nonstop KrisFlyer 60,000 60,000"]);
      expect(text(render({ trip: FLY }))).toMatch(/1,35,000 miles needed .*₹18,000 taxes, about .*Find 3 seats on Singapore Airlines/);
    } finally { seats = 1; }
  });
  it("narrowed to one programme, shows what to move from which card", () => {
    const t = text(render({ only: "miles_and_more" }));
    expect(t).toContain("Trips with Miles & More miles Show all programmes");
    expect(t).toContain("37,500 Move 46,875 EDGE of 5,00,000");
  });
  it("says so when nothing is covered, and points to the way out", () => {
    expect(text(render({ book: [] }))).toContain("No luxury trip in the price book is fully covered yet. Choose a route or a city above to see what to top up.");
  });
});

describe("a route", () => {
  const html = render({ trip: FLY }), t = text(html);
  it("answers first: the best way, its figures, then everything else", () => {
    expect(t).toMatch(/Best way Use the KrisFlyer miles you already have .* 45,000 miles needed 60,000 miles you have ₹6,000 taxes, about/);
    expect(t.indexOf("Best way")).toBeLessThan(t.indexOf("Other ways"));
    expect(html).not.toMatch(/<details[^>]* open/);
  });
  it("then every other way, least to transfer first, unreachable last", () => {
    expect(rowsOf(html)).toEqual([
      "Infinia Finnair British Airways Malaysia Airlines Business, via Kuala Lumpur 38,500 Avios Move 39,000 Infinia of 1,50,000",
      "Magnus Miles & More Lufthansa partner Business, nonstop 37,500 miles Move 46,875 EDGE of 5,00,000",
      "HSBC Premier EVA Air EVA Air Business, nonstop 40,000 miles Needs 80,000 HSBC Premier balance not added", // 2:1
      "HSBC Premier JAL Japan Airlines Business, nonstop 9,00,000 miles Needs 9,00,000 HSBC Premier balance not added",
    ]);
  });
  it("dates its prices and says what a check costs before he asks for one", () => {
    expect(t).toContain("Usual prices, checked between 20 Dec 2026 and 27 Dec 2026. Check prices again");
    expect(html).toContain('title="Looks up this route now, about a rupee on your Anthropic key"');
  });
  it("warns that transfers can't be undone, wherever a transfer is suggested", () => {
    expect(t).toContain("Transfers can’t be undone.");
    expect(text(render({ trip: STAY }))).toContain("Transfers can’t be undone.");
  });
  it("uses the return route's prices only when it says so", () => {
    expect(text(render({ trip: { kind: "flight", from: "SIN", to: "BLR" } }))).toContain("These prices are for Bengaluru to Singapore.");
  });
});

describe("a stay", () => {
  const html = render({ trip: STAY }), t = text(html);
  it("adds up the nights and shows cash in the hotel's own currency", () => {
    expect(t).toMatch(/Made-up Palace, on your Marriott points 3 nights, nothing to transfer. 1,50,000 points, 3 nights 1,60,000 points you have US\$394 cash price a night/);
  });
  it("won't offer to sort by cash when the prices are in different currencies", () => {
    expect(html).not.toContain("Highest cash price");
    expect(render({ trip: STAY, book: BOOK.filter((p) => p.program !== "ihg") })).toContain("Highest cash price");
  });
  it("counts Accor points as money off, €40 for every 2,000", () => expect(t).toContain("€80 off"));
});

describe("checking prices again", () => {
  it("shows progress, the result, and a failure with a way to retry", () => {
    expect(text(render({ trip: FLY }, { status: "checking" }))).toContain("Checking Bengaluru to Singapore now. This takes about a minute.");
    expect(text(render({ trip: FLY }, { status: "done", text: "3 prices confirmed" }))).toContain("Checked just now. 3 prices confirmed");
    const failed = text(render({ trip: FLY }, { status: "failed", text: "Claude is busy right now." }));
    expect(failed).toContain("Claude is busy right now. Try again");
    expect(failed).toContain("45,000 miles needed"); // the saved prices stay
  });
  it("a place with no prices offers to look, says the cost, and never a made-up price", () => {
    const t = text(render({ trip: { kind: "flight", from: "BLR", to: "LON" } }));
    expect(t).toContain("No saved prices for Bengaluru to London yet");
    expect(t).toContain("costs about a rupee on your Anthropic key");
    expect(t).toContain("Look them up");
    expect(t).not.toContain("Best way");
  });
  it("offers the other travel style when only that one has prices", () => {
    const t = text(render({ trip: FLY, book: [flight("krisflyer", "Singapore Airlines", 19000, { style: "economy" })] }));
    expect(t).toContain("No luxury flight prices for Bengaluru to Singapore yet");
    expect(t).toContain("See economy instead");
  });
  it("shows it when the monthly check has stopped working", () => {
    expect(render({ trip: FLY, health: { ok: false, text: "The monthly price check last worked 50 days ago." } })).toContain('<p class="note alert">The monthly price check last worked 50 days ago.</p>');
  });
});
