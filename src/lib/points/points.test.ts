import { describe, expect, it } from "vitest";
import type { AwardPrice } from "@/lib/award-prices/book";
import { planTrip, topUp } from "@/lib/award-prices/plan";
import type { LoyaltyRow, RewardBalanceRow } from "@/lib/perks";
import type { RedemptionCard } from "@/lib/redemptions-data";
import { AXIS_TRANSFER_CUTOVER } from "@/lib/transfer-partners/cards";
import type { ProgramKey } from "@/lib/transfer-partners/programs";
import { chainRatio, fmtMoney, hostOf, listOf, progName, ALL_PROGRAMS } from "./labels";
import { bestWay, cardFullName, mapCards, nextExpiry, nextOf, ownerOf, planWallet, pointsCards, reachOf } from "./wallet";
import { anyHotel, bestWords, goodToKnow, sourceLine, stepsFor, whyShort } from "./words";

// Made-up cards, endings and balances throughout.
const NOW = new Date("2026-12-28T06:00:00Z");
const JANUARY = new Date("2027-01-02T06:00:00Z");
const card = (id: string, product_key: string, nickname: string | null = null, last4 = "1111"): RedemptionCard => ({ id, product_key, nickname, last4 });
const balance = (card_id: string, amount: number, as_of = "2026-12-15", extra: Partial<RewardBalanceRow> = {}): RewardBalanceRow =>
  ({ id: `${card_id}-${as_of}`, card_id, program: "x", balance: amount, as_of, points_expire_on: null, notes: null, created_at: `${as_of}T00:00:00Z`, ...extra });
const account = (program_name: string, points_balance: number | null, extra: Partial<LoyaltyRow> = {}): LoyaltyRow => ({
  id: program_name, program_name, program_type: "airline", member_id: null, tier: null, tier_expires_on: null, points_balance,
  points_expire_on: null, linked_card: null, notes: null, updated_at: "2026-12-01T00:00:00Z", ...extra,
});
const flight = (program: ProgramKey, points: number, extra: Partial<AwardPrice> = {}): AwardPrice => ({
  kind: "flight", place: "BLR>SIN", style: "luxury", program, title: "Singapore Airlines", detail: "Business, nonstop", stops: 0,
  points, cash: 6000, currency: "INR", moves: false, source_url: "https://www.mainlymiles.com/x", checked_on: "2026-12-27", ...extra,
});
const hotel = (program: ProgramKey, title: string, points: number, extra: Partial<AwardPrice> = {}): AwardPrice => ({
  kind: "hotel", place: "SIN", style: "luxury", program, title, detail: "", stops: null, points, cash: 394, currency: "USD",
  moves: true, source_url: "https://example.com", checked_on: "2026-12-28", ...extra,
});

const DATA = {
  cards: [card("m", "axis_magnus_burgundy"), card("i", "hdfc_infinia"), card("p", "axis_magnus_burgundy", "Magnus Burgundy - Papa", "2222"),
    card("s", "hdfc_swiggy"), card("h", "hsbc_premier")],
  rewards: [balance("m", 500000), balance("i", 150000), balance("p", 700000)],
  loyalty: [account("KrisFlyer", 60000, { points_expire_on: "2027-05-31" }), account("Hilton Honors", 9000, { program_type: "hotel", tier: "Gold" })],
};
const build = (now = NOW, data = DATA) => { const cards = pointsCards(data, now); return { cards, wallet: planWallet(data, cards, [], now) }; };

describe("whose card is it", () => {
  it.each([
    ["Magnus Burgundy - Papa", "Papa"], ["Papa's Magnus", "Papa"], ["Papa’s Magnus", "Papa"], ["Magnus (Mum)", "Mum"], ["Infinia – Ravi Kumar", "Ravi Kumar"], ["HSBC Premier - Asha", "Asha"],
    ["Magnus - Burgundy", null], ["HDFC Infinia", null], ["Infinia - 1234", null], ["Axis - Main card", null], ["", null], [null, null], ["Travel - Old", null],
  ])("%s → %s", (nickname, owner) => expect(ownerOf(nickname)).toBe(owner));
});

describe("cards and balances", () => {
  it("lists earning cards, drops cashback ones, and never turns a missing balance into zero", () => {
    const { cards } = build();
    expect(cards.map(cardFullName)).toEqual(["Magnus", "Infinia", "Papa’s Magnus", "HSBC Premier"]);
    expect(cards.find((c) => c.id === "h")!.balance).toBeNull();
  });
  it("tells two of his own cards apart by their endings", () => {
    const { cards } = build(NOW, { ...DATA, cards: [card("a", "hdfc_infinia", null, "1234"), card("b", "hdfc_infinia", null, "5678")] });
    expect(cards.map((c) => c.name)).toEqual(["Infinia ••1234", "Infinia ••5678"]);
  });
  it("plans with the family's cards too, his own first, each marked with its owner", () => {
    const { wallet } = build();
    expect(wallet.sources.filter((s) => s.spec).map((s) => [s.id, s.owner ?? null, s.name])).toEqual([
      ["m", null, "Magnus"], ["i", null, "Infinia"], ["h", null, "HSBC Premier"], ["p", "Papa", "Papa’s Magnus"]]);
    expect(wallet.family.map((f) => f.owner)).toEqual(["Papa"]);
  });
  it("keeps each person's accounts apart, however the name was typed", () => {
    const { wallet } = build(NOW, { ...DATA, loyalty: [account("KrisFlyer", 60000), account("KrisFlyer", 9000, { id: "k2", owner: "papa " }), account("Hilton Honors", 500, { owner: "Asha", tier: "Gold" })] });
    expect(wallet.held).toEqual({ krisflyer: 60000 });
    expect(wallet.hiltonStatus).toBe(false);
    expect(wallet.family.map((f) => [f.owner, f.held, f.hiltonStatus])).toEqual([["Papa", { krisflyer: 9000 }, false], ["Asha", { hilton: 500 }, true]]);
  });
  it("an email about his account never dates a family member's", () => {
    const expiries = [{ program: "krisflyer" as const, asOf: "2026-12-01", batches: [{ on: "2027-05-31", amount: 2300 }] }];
    expect(nextExpiry("krisflyer", account("KrisFlyer", 60000, { owner: "Asha", points_expire_on: "2028-01-01" }), expiries, "2026-12-28")).toEqual({ on: "2028-01-01", amount: null });
    expect(nextExpiry("krisflyer", account("KrisFlyer", 60000, { owner: "Asha" }), expiries, "2026-12-28")).toBeNull();
  });
  it("uses the fuller of two accounts in one programme instead of adding them up", () => {
    const { wallet } = build(NOW, { ...DATA, loyalty: [account("KrisFlyer", 10000), account("KrisFlyer Singapore Airlines", 30000, { id: "two" })] });
    expect(wallet.held.krisflyer).toBe(30000);
  });
  it("an account with no balance stays unknown, and a zero stays zero", () => {
    const { wallet } = build(NOW, { ...DATA, loyalty: [account("KrisFlyer", null), account("Air Canada Aeroplan", 0)] });
    expect("krisflyer" in wallet.held).toBe(false);
    expect(wallet.held.aeroplan).toBe(0);
  });
  it("prices the move after Axis's change only until the change happens", () => {
    expect(build(NOW).wallet.later).toBeDefined();
    expect(build(new Date(AXIS_TRANSFER_CUTOVER)).wallet.later).toBeUndefined();
  });
  it("reads Hilton status from the tier, not from being a member", () => {
    expect(build().wallet.hiltonStatus).toBe(true);
    expect(build(NOW, { ...DATA, loyalty: [account("Hilton Honors", 9000, { tier: "Member" })] }).wallet.hiltonStatus).toBe(false);
  });
});

describe("what expires next", () => {
  const row = account("KrisFlyer", 60000, { points_expire_on: "2028-01-01" });
  it("prefers the email's own breakdown, skipping batches already gone", () => {
    const expiries = [{ program: "krisflyer" as const, asOf: "2026-12-01", batches: [{ on: "2026-11-30", amount: 5 }, { on: "2027-05-31", amount: 2300 }] }];
    expect(nextExpiry("krisflyer", row, expiries, "2026-12-28")).toEqual({ on: "2027-05-31", amount: 2300 });
  });
  it("falls back to the saved date, without inventing how many", () => {
    expect(nextExpiry("krisflyer", row, [], "2026-12-28")).toEqual({ on: "2028-01-01", amount: null });
  });
  it("a date he typed stays after a later email that only brings a new balance", () => {
    const old = [{ program: "accor" as const, asOf: "2026-09-28", batches: [{ on: "2027-01-15", amount: 900 }] }];
    const row = account("Accor ALL", 6000, { program_type: "hotel", source: "parsed", updated_at: "2026-12-20T00:00:00Z", points_expire_on: "2027-11-02", expiry_as_of: "2026-12-10" });
    expect(nextExpiry("accor", row, old, "2026-12-28")).toEqual({ on: "2027-11-02", amount: null });
    // A newer notice still wins over it.
    expect(nextExpiry("accor", row, [{ ...old[0], asOf: "2026-12-15" }], "2026-12-28")).toEqual({ on: "2027-01-15", amount: 900 });
  });
  it("a date already past never steers a plan", () => {
    const { wallet } = build(NOW, { ...DATA, loyalty: [account("KrisFlyer", 60000, { points_expire_on: "2026-12-01" })] });
    expect(wallet.expires?.krisflyer).toBeUndefined();
  });
});

describe("the map", () => {
  const spec = (key: string, now = NOW) => mapCards(build(now).cards, now).find((c) => c.product_key === key)!;
  it("shows one entry per kind of card, with his own balance only", () => {
    const all = mapCards(build().cards, NOW);
    expect(all.map((c) => c.name)).toEqual(["Magnus", "Infinia", "HSBC Premier"]);
    expect(all[0].balance).toBe(500000);
  });
  it("keeps full value for Infinia into British Airways by going through Finnair", () => {
    const way = bestWay(spec("hdfc_infinia").now, "ba_avios")!;
    expect(way.hops.map((h) => h.program)).toEqual(["finnair", "ba_avios"]);
    expect(chainRatio(way.hops).text).toBe("1:1");
  });
  it("never shows a trip through Marriott as a card's own rate", () => {
    expect(bestWay(spec("hsbc_premier").now, "aadvantage")).toBeNull();
    expect(reachOf(spec("hdfc_infinia").now).reached.every((r) => !r.way.hops.slice(0, -1).some((h) => h.program === "marriott"))).toBe(true);
  });
  it("shows Magnus's January rates beside today's, then only the new ones", () => {
    const m = spec("axis_magnus_burgundy");
    expect(chainRatio(bestWay(m.now, "krisflyer")!.hops).text).toBe("5:4");
    expect(chainRatio(bestWay(m.later, "krisflyer")!.hops).text).toBe("5:2");
    expect(chainRatio(bestWay(spec("axis_magnus_burgundy", JANUARY).now, "krisflyer")!.hops).text).toBe("5:2");
  });
  it("sorts every programme into reached or not, none lost", () => {
    const { reached, missed } = reachOf(spec("axis_magnus_burgundy").now);
    expect([...reached.map((r) => r.program), ...missed].sort()).toEqual([...ALL_PROGRAMS].sort());
    expect(missed).toContain("marriott");
  });
});

describe("the sentences", () => {
  const today = "2026-12-28";
  const say = (price: AwardPrice, units = 1, data = DATA, now = NOW) => {
    const { wallet } = build(now, data);
    const o = planTrip([price], units, wallet)[0];
    return { o, wallet, best: bestWords(o, units, today, wallet.next[price.program]), steps: stepsFor(o, units), know: goodToKnow(o, units, wallet) };
  };
  it("miles he already has", () => {
    const { best, steps } = say(flight("krisflyer", 45000));
    expect(best).toEqual({ label: "Best way", reached: true, headline: "Use the KrisFlyer miles you already have",
      reason: "Singapore Airlines, business, nonstop. Your miles expire on 31 May 2027, so spend these first." });
    expect(steps).toEqual(["Find the seat on Singapore Airlines.", "Book with KrisFlyer."]);
  });
  it("a top-up says how short, how much to move, and the same ratio", () => {
    // 2 × 45,000 = 90,000; he has 60,000; Infinia moves 1:1.
    const { best, steps, o } = say(flight("krisflyer", 45000), 2);
    expect(o.topUp.gap).toBe(30000);
    expect(best.headline).toBe("Top up your KrisFlyer miles");
    expect(best.reason).toBe("Singapore Airlines, business, nonstop. You are 30,000 short: move 30,000 Infinia points, 1:1.");
    expect(steps).toEqual(["Find 2 seats on Singapore Airlines.", "Move 30,000 Infinia points to KrisFlyer.", "Book with KrisFlyer."]);
  });
  it("a chain spells out every step and what the detour saves", () => {
    const { best, steps, know } = say(flight("ba_avios", 38500, { title: "Malaysia Airlines", detail: "Business, via Kuala Lumpur", stops: 1 }));
    expect(best.headline).toBe("Move Infinia points to British Airways");
    expect(best.reason).toContain("Move 39,000 Infinia points through Finnair, 1:1.");
    expect(steps).toEqual(["Find the seat on Malaysia Airlines.", "Move 39,000 Infinia points to Finnair.",
      "Move the Avios from Finnair to British Airways, 1:1.", "Book with British Airways."]);
    expect(know).toContain("Going straight to British Airways would take 77,000. The Finnair step saves 38,000.");
    expect(know).toContain("500 Avios will be left over, because the bank moves round amounts.");
  });
  it("Magnus says what the same seat costs from January, but not once January is here", () => {
    const { know, best } = say(flight("miles_and_more", 37500));
    expect(best.reason).toContain("Move 46,875 Magnus EDGE points, 5:4.");
    expect(know[0]).toBe("From 1 January the same trip takes 62,500 Magnus EDGE points.");
    expect(say(flight("miles_and_more", 37500), 1, DATA, JANUARY).know.join(" ")).not.toContain("From 1 January");
  });
  it("points out a card with no balance that would do it for less", () => {
    const { know } = say(flight("jal", 40000));
    expect(know.some((k) => k.startsWith("HSBC Premier would need only 40,000 points."))).toBe(true);
  });
  it("never calls something he can't cover the best way", () => {
    const poor = { ...DATA, rewards: [balance("i", 5000)], loyalty: [] };
    const { best } = say(flight("krisflyer", 45000), 1, poor);
    expect(best).toMatchObject({ label: "Closest option", reached: false, headline: "You are 40,000 KrisFlyer miles short" });
    expect(best.reason).toContain("That counts every point you could move. With one card it would take 45,000 Infinia points, and you have 5,000.");
  });
  it("says so when nothing he holds reaches a programme", () => {
    const { best } = say(flight("eva", 40000), 1, { ...DATA, cards: [card("i", "hdfc_infinia")] });
    expect(best.headline).toBe("None of your cards move points to EVA Air");
  });
  it("names the bank's cap when the balance is there but the bank won't move it", () => {
    const rich = { ...DATA, cards: [card("m", "axis_magnus_burgundy")], rewards: [balance("m", 900000)], loyalty: [] };
    const { best } = say(flight("krisflyer", 180000), 1, rich);
    expect(best.reached).toBe(false);
    expect(best.reason).toContain("the bank moves at most 2,00,000 a year");
  });
  it("combines two cards and lists both", () => {
    const two = { ...DATA, rewards: [balance("m", 50000), balance("i", 30000)], loyalty: [] };
    const { best, o } = say(flight("krisflyer", 60000), 1, two);
    expect(o.topUp.moves).toHaveLength(2);
    expect(best.headline).toBe("Combine Infinia and Magnus into KrisFlyer");
    expect(best.reason).toContain("Move 30,000 Infinia points and 37,500 Magnus EDGE points.");
  });
  it("a stay counts Marriott's free fifth night in both the total and the note", () => {
    const rich = { ...DATA, loyalty: [account("Marriott Bonvoy", 220000, { program_type: "hotel" })] };
    const five = say(hotel("marriott", "The St. Regis", 50000), 5, rich);
    expect(five.o.total).toBe(200000);
    expect(five.best).toMatchObject({ headline: "The St. Regis, on your Marriott points", reason: "5 nights, nothing to transfer." });
    expect(five.know).toContain("Marriott charges you for four nights out of every five.");
    expect(say(hotel("marriott", "The St. Regis", 50000), 1, rich).best.reason).toBe("1 night, nothing to transfer.");
  });
  it("says which way a price moved", () => {
    expect(say(flight("krisflyer", 45000, { previous_points: 40000 })).know).toContain("Up from 40,000 at an earlier check.");
    expect(say(flight("krisflyer", 45000, { previous_points: 50000 })).know).toContain("Down from 50,000 at an earlier check.");
  });
  it("names the source and the day it was read", () => {
    expect(sourceLine(say(flight("krisflyer", 45000)).o)).toBe("Price from mainlymiles.com, checked 27 Dec 2026");
  });
});

describe("the sentences for a family", () => {
  const FAMILY = {
    cards: [card("i", "hdfc_infinia"), card("a", "hsbc_premier", "HSBC Premier - Asha", "2222")],
    rewards: [balance("i", 300000), balance("a", 100000)], loyalty: [] as LoyaltyRow[],
  };
  const his = (name: string, n: number, extra: Partial<LoyaltyRow> = {}) => account(name, n, extra);
  const ashas = (name: string, n: number, extra: Partial<LoyaltyRow> = {}) => account(name, n, { id: `asha-${name}`, owner: "Asha", ...extra });
  const say = (p: AwardPrice, units: number, loyalty: LoyaltyRow[], over: Partial<typeof FAMILY> = {}) => {
    const data = { ...FAMILY, ...over, loyalty };
    const wallet = planWallet(data, pointsCards(data, NOW), [], NOW);
    const o = planTrip([p], units, wallet)[0];
    return { o, best: bestWords(o, units, "2026-12-28", nextOf(wallet, o.by, p.program)), steps: stepsFor(o, units), know: goodToKnow(o, units, wallet) };
  };

  it("pools Marriott: into Asha's account first, then across to his", () => {
    const { best, steps, know } = say(hotel("marriott", "The St. Regis", 60000), 1, [his("Marriott Bonvoy", 40000)]);
    expect(best).toMatchObject({ reached: true, headline: "The St. Regis, on topped-up Marriott points" });
    expect(best.reason).toBe("1 night. You are 20,000 short: move 20,000 points from Asha’s HSBC Premier, 1:1. Then send Asha’s Marriott points to your account for free.");
    expect(steps).toEqual(["Check the points price for your dates.", "Move 20,000 points from Asha’s HSBC Premier to Asha’s Marriott account.",
      "Send 20,000 Marriott points from Asha’s account to yours. It’s free.", "Book with Marriott."]);
    expect(know).toContain("Using only your own points, it would take 40,000 Infinia points.");
    expect(know).toContain("Asha needs a Marriott account, because the bank only moves points to the cardholder’s own.");
    expect(know.some((k) => k.startsWith("Free between two members: at least 1,000 at a time"))).toBe(true);
  });
  it("doesn't ask for an account Asha already has", () => {
    const { know } = say(hotel("marriott", "The St. Regis", 60000), 1, [his("Marriott Bonvoy", 40000), ashas("Marriott Bonvoy", 0)]);
    expect(know.join(" ")).not.toContain("Asha needs a");
  });
  it("sends two saved balances together with nothing to move from a bank", () => {
    const { best, steps } = say(hotel("marriott", "The St. Regis", 60000), 1, [his("Marriott Bonvoy", 40000), ashas("Marriott Bonvoy", 30000)], { cards: [], rewards: [] });
    expect(best.reason).toBe("1 night. You are 20,000 short: send 20,000 points from Asha’s Marriott Bonvoy to your account for free.");
    expect(steps).toEqual(["Check the points price for your dates.", "Send 20,000 Marriott points from Asha’s account to yours. It’s free.", "Book with Marriott."]);
  });
  it("joins a family pool where the programme has one", () => {
    const { best, steps } = say(flight("aeroplan", 50000), 1, [his("Air Canada Aeroplan", 20000), ashas("Air Canada Aeroplan", 30000)], { cards: [], rewards: [] });
    expect(best.headline).toBe("Use Asha’s Aeroplan points too");
    expect(steps[1]).toBe("Join Aeroplan’s free family pool with Asha, so both balances count.");
  });
  it("books separately where miles can't be pooled, and says who books what", () => {
    const { best, steps, know } = say(flight("krisflyer", 45000), 2, [his("KrisFlyer", 50000), ashas("KrisFlyer", 50000)], { cards: [], rewards: [] });
    expect(best).toMatchObject({ reached: true, headline: "Book from two KrisFlyer accounts" });
    expect(best.reason).toBe("Singapore Airlines, business, nonstop. 1 seat from your KrisFlyer account and 1 seat from Asha’s KrisFlyer account. Nothing to transfer.");
    expect(steps).toEqual(["Find 2 seats on Singapore Airlines.", "Book 1 seat with KrisFlyer from your account.", "Book 1 seat with KrisFlyer from Asha’s account."]);
    expect(know.some((k) => k.startsWith("Add the traveller as a nominee first."))).toBe(true);
  });
  it("says what one booking would take when separate ones save moving points", () => {
    const { o, know } = say(flight("krisflyer", 45000), 2, [his("KrisFlyer", 50000), ashas("KrisFlyer", 50000)]);
    expect(o.parts).toHaveLength(2);
    expect(know).toContain("On one booking, it would take 40,000 Infinia points.");
  });
  it("books from Asha's account when Asha has the miles, and warns if the rule on that isn't known", () => {
    const { best, steps, know } = say(flight("jal", 40000), 1, [ashas("JAL Mileage Bank", 41000, { points_expire_on: "2027-05-31" })]);
    expect(best.headline).toBe("Use the JAL miles Asha already has");
    expect(best.reason).toBe("Singapore Airlines, business, nonstop. Book from Asha’s account. Asha’s miles expire on 31 May 2027, so spend these first.");
    expect(steps.at(-1)).toBe("Book with JAL from Asha’s account.");
    expect(know).toContain("We couldn’t confirm JAL’s rule on booking for someone else, so check it before you move any points.");
  });
  it("moves Asha's card to Asha's own miles, never to his", () => {
    const { best, steps } = say(flight("eva", 40000), 1, []);
    expect(best.headline).toBe("Move Asha’s HSBC Premier points to EVA Air");
    expect(best.reason).toContain("Move 80,000 points from Asha’s HSBC Premier, 2:1. Book from Asha’s account.");
    expect(steps.slice(1)).toEqual(["Move 80,000 points from Asha’s HSBC Premier to Asha’s EVA Air account.", "Book with EVA Air from Asha’s account."]);
  });
  it("points at Asha's card when its balance isn't saved, and says whose account it would book from", () => {
    const { know } = say(flight("krisflyer", 45000), 1, [], { rewards: [balance("i", 1000000)], cards: [card("i", "axis_magnus_burgundy"), FAMILY.cards[1]] });
    expect(know).toContain("Asha’s HSBC Premier would need only 45,000 points, booked from Asha’s own KrisFlyer account. Add its balance to compare.");
  });
  it("names the programme's own limit when that is what stops it", () => {
    const data = { ...FAMILY, cards: [FAMILY.cards[1]], rewards: [balance("a", 900000)], loyalty: [] };
    const { wanted } = topUp("marriott", 250000, 120000, planWallet(data, pointsCards(data, NOW), [], NOW).sources);
    expect(whyShort(wanted!)).toBe("With one card it would take 1,30,000 points from Asha’s HSBC Premier, and one member can send at most 1,00,000 a year.");
  });
  it("answers for a hotel he types too", () => {
    const data = { ...FAMILY, loyalty: [his("Marriott Bonvoy", 40000)] };
    const wallet = planWallet(data, pointsCards(data, NOW), [], NOW);
    expect(anyHotel("marriott", 60000, 1, wallet)).toEqual({ covered: false, extra: null,
      text: "20,000 short for 1 night. Move 20,000 points from Asha’s HSBC Premier, 1:1. Then send Asha’s Marriott points to your account for free." });
    const hers = { ...data, loyalty: [ashas("IHG One Rewards", 90000, { program_type: "hotel" })] };
    expect(anyHotel("ihg", 40000, 2, planWallet(hers, pointsCards(hers, NOW), [], NOW))).toMatchObject({ covered: true, text: "80,000 of Asha’s 90,000 points." });
  });
});

describe("another hotel?", () => {
  const { wallet } = build();
  it("covered, short with a card that covers it, and out of reach", () => {
    expect(anyHotel("hilton", 3000, 3, wallet)).toMatchObject({ covered: true, text: "9,000 of your 9,000 points." });
    expect(anyHotel("ihg", 40000, 3, wallet)).toMatchObject({ covered: false, text: "1,20,000 short for 3 nights. Move 1,20,000 of your 1,50,000 Infinia points." });
    expect(anyHotel("postcard", 900000, 3, wallet)!.text).toBe("27,00,000 short for 3 nights. Your saved balances don’t cover it.");
  });
  it("mentions a cheaper card without a balance instead of recommending it", () => {
    const r = anyHotel("marriott", 50000, 1, wallet)!;
    expect(r.text).toContain("Move 1,00,000 of your 1,50,000 Infinia points.");
    expect(r.extra).toBe("HSBC Premier would need 50,000 points. Add its balance to compare.");
  });
  it.each([0, -5, NaN, 1.5, 99_999_999])("ignores %s", (n) => expect(anyHotel("marriott", n, 1, wallet)).toBeNull());
});

describe("small wording", () => {
  it("money in its own currency", () => {
    expect(fmtMoney(123456, "INR")).toBe("₹1,23,456");
    expect(fmtMoney(394, "USD")).toBe("US$394");
    expect(fmtMoney(40, "EUR")).toBe("€40");
    expect(fmtMoney(500, "not money")).toBe("500 not money");
  });
  it("lists, hosts and names", () => {
    expect([listOf([]), listOf(["a"]), listOf(["a", "b"]), listOf(["a", "b", "c"])]).toEqual(["", "a", "a and b", "a, b and c"]);
    expect(hostOf("https://www.jal.co.jp/x")).toBe("jal.co.jp");
    expect(hostOf("nonsense")).toBeNull();
    expect(new Set(ALL_PROGRAMS.map(progName)).size).toBe(ALL_PROGRAMS.length);
  });
});
