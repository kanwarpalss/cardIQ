import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AwardPrice } from "@/lib/award-prices/book";
import type { LoyaltyRow } from "@/lib/perks";
import { ALL_PROGRAMS } from "@/lib/points/labels";
import { mapCards, pointsCards } from "@/lib/points/wallet";
import type { ProgramKey } from "@/lib/transfer-partners/programs";
import PartnerSheet, { firstSentences, goodFor } from "./PartnerSheet";

const NOW = new Date("2026-12-28T06:00:00Z");
const CARDS = mapCards(pointsCards({ cards: ["axis_magnus_burgundy", "hdfc_infinia"].map((k) => ({ id: k, product_key: k, nickname: null, last4: "1111" })), rewards: [] }, NOW), NOW);
const account = (points_balance: number | null): LoyaltyRow => ({ id: "a", program_name: "KrisFlyer", program_type: "airline", member_id: null, tier: null, tier_expires_on: null,
  points_balance, points_expire_on: null, linked_card: null, notes: null, updated_at: "2026-12-01T00:00:00Z" });
const price = (place: string, style: "economy" | "luxury", points: number, program: ProgramKey = "krisflyer"): AwardPrice => ({
  kind: "flight", place, style, program, title: "Singapore Airlines", detail: style === "luxury" ? "Business, nonstop" : "Economy, nonstop", stops: 0, points, cash: null, currency: null,
  moves: false, source_url: "https://example.com", checked_on: "2026-12-27" });

const render = (program: ProgramKey, over: object = {}) => renderToStaticMarkup(createElement(PartnerSheet, {
  program, cards: CARDS, rateChange: true, accounts: [], next: undefined, book: [], home: "BLR", onClose: () => {}, onEdit: () => {}, onAdd: () => {}, onPlan: () => {}, onTrip: () => {}, ...over }));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

describe("one programme's sheet", () => {
  it("what he has, every way in with both rates, and what expires", () => {
    const t = text(render("krisflyer", { accounts: [account(60000)], next: { on: "2027-05-31", amount: 2300 }, book: [price("BLR>SIN", "luxury", 45000)] }));
    expect(t).toContain("Star Alliance Singapore KrisFlyer You have 60,000 miles");
    expect(t).toMatch(/From Now From 1 Jan Infinia 1:1 1:1 Magnus .*5:4 5:2/);
    expect(t).toContain("Bengaluru to Singapore Business, nonstop on Singapore Airlines 45,000 a seat");
    expect(t).toContain("2,300 of yours expire on 31 May 2027.");
  });
  it("shows editable account notes alongside the statement expiry", () => {
    const notes = "3,500 miles — 31 Aug 2028 (estimated)\n9,000 miles — 31 Oct 2029 (estimated)";
    const html = render("krisflyer", { accounts: [{ ...account(14800), source: "manual", notes }], next: { on: "2027-05-31", amount: 2300 } });
    expect(text(html)).toContain("14,800 miles (saved manually)");
    expect(text(html)).toContain("Expiry 2,300 of yours expire on 31 May 2027. From your statement.");
    expect(html).toContain(notes);
    expect(html).toMatch(/class="[^"]*whitespace-pre-line/);
  });
  it("one ratio column when January changes nothing for this programme", () => {
    const t = text(render("marriott"));
    expect(t).toContain("From Ratio Infinia");
    expect(t).not.toContain("From 1 Jan");
  });
  it("a missing balance is never shown as zero, and no account offers to add one", () => {
    expect(text(render("krisflyer", { accounts: [account(null)] }))).toContain("Balance not added yet");
    expect(text(render("krisflyer"))).toContain("You haven’t added an account. Add it");
  });
  it("says so when no card gets there", () => expect(text(render("virgin"))).toContain("None of your cards move points here."));
  it("gives the family's balances, and the sharing and booking rules", () => {
    const t = text(render("krisflyer", { accounts: [account(60000), { ...account(20000), id: "b", owner: "Asha" }], family: [{ owner: "Asha", held: { krisflyer: 20000 }, next: { krisflyer: { on: "2028-02-29", amount: null } } }] }));
    expect(t).toContain("You have 60,000 miles");
    expect(t).toContain("Asha’s show an expiry of 29 Feb 2028.");
    expect(t).toMatch(/Asha has 20,000 miles/);
    expect(t).toMatch(/Family .*nominee/);
    expect(text(render("marriott"))).toContain("Free between two members: at least 1,000 at a time");
  });
  it("Qatar shows its one bridge, from British Airways", () => {
    const t = text(render("qatar_avios"));
    expect(t).toContain("British Airways Avios");
    expect(t).not.toMatch(/(Finnair|Iberia) Avios \d/);
  });
  it.each(ALL_PROGRAMS)("%s opens without a gap or a stray value", (program) => {
    const t = text(render(program));
    expect(t).toContain("Ways in");
    expect(t).not.toMatch(/undefined|null|NaN|\[object/);
  });
});

it("suggests trips from home first, one a place, the nicer cabin ahead", () => {
  const book = [price("DEL>LON", "luxury", 90000), price("BLR>SIN", "economy", 19000), price("BLR>SIN", "luxury", 45000), price("BLR>BKK", "economy", 12000), price("BLR>PAR", "luxury", 9, "jal")];
  expect(goodFor(book, "krisflyer", "BLR").map((p) => [p.place, p.points])).toEqual([["BLR>SIN", 45000], ["BLR>BKK", 12000], ["DEL>LON", 90000]]);
});

it("cuts a note at whole sentences only", () => {
  expect(firstSentences("Costs 1.5 points. Next one. Third.", 2)).toBe("Costs 1.5 points. Next one.");
});
