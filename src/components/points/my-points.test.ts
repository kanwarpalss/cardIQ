import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { LoyaltyRow, RewardBalanceRow } from "@/lib/perks";
import { mapCards, pointsCards } from "@/lib/points/wallet";
import type { RedemptionsData } from "@/lib/redemptions-data";
import MyPoints, { type MyPointsProps } from "./MyPoints";
import TransferMap from "./TransferMap";
import { PasswordHint, PickPoints } from "./Unlock";

// Made-up cards, endings and balances.
const NOW = new Date("2026-12-28T06:00:00Z");
const card = (id: string, product_key: string, nickname: string | null = null) => ({ id, product_key, nickname, last4: "1111" });
const balance = (card_id: string, amount: number): RewardBalanceRow => ({ id: `b-${card_id}`, card_id, program: "x", balance: amount, as_of: "2026-12-15", points_expire_on: null, notes: null, created_at: "2026-12-15T00:00:00Z" });
const account = (id: string, program_name: string, points_balance: number | null, extra: Partial<LoyaltyRow> = {}): LoyaltyRow => ({
  id, program_name, program_type: "airline", member_id: null, tier: null, tier_expires_on: null, points_balance, points_expire_on: null, linked_card: null, notes: null, updated_at: "2026-12-01T00:00:00Z", ...extra });
const DATA: RedemptionsData = {
  cards: [card("m", "axis_magnus_burgundy"), card("p", "axis_magnus_burgundy", "Magnus - Papa"), card("h", "hsbc_premier"), card("s", "hdfc_swiggy")],
  rewards: [balance("m", 500000), balance("p", 70000)],
  loyalty: [account("k", "KrisFlyer", 60000, { tier: "KrisFlyer" }), account("a", "Aeroplan", 0), account("j", "JAL Mileage Bank", null), account("i", "Club ITC", 3000, { program_type: "hotel", tier: "Member" })],
  vouchers: [], expiring: [], perksTableMissing: false, vouchersTableMissing: false, expiryColumnMissing: false, error: null,
};
const render = (over: Partial<MyPointsProps> = {}) => {
  const data = over.data ?? DATA;
  return renderToStaticMarkup(createElement(MyPoints, {
    data, cards: pointsCards(data, NOW), expiries: [], next: {}, statements: [], email: { at: "2026-12-28T03:00:00Z", problem: null }, now: NOW, editing: null,
    onEditing: () => {}, onSaved: async () => {}, onAdd: () => {}, onPartner: () => {}, onNavigate: () => {}, ...over }));
};
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const row = (html: string, name: string) => text(html.split(/(?=<div class="row acct)/).find((r) => text(r.slice(0, 900)).startsWith(name))!.split('<div class="sec"')[0]);

describe("every balance in one table", () => {
  const html = render(), t = text(html);
  it("cards, then airlines, then hotels, with cashback cards explained", () => {
    expect(["Cards Magnus", "Airlines", "Hotels Club ITC"].map((s) => t.indexOf(s))).toEqual([...["Cards Magnus", "Airlines", "Hotels Club ITC"].map((s) => t.indexOf(s))].sort((a, b) => a - b));
    expect(t.indexOf("Cards Magnus")).toBeGreaterThan(-1);
    expect(t).toContain("Swiggy pays cashback, so there are no points to move.");
  });
  it("a row says how much, from where, how fresh and when it expires", () => {
    expect(row(html, "Magnus 5")).toContain("Magnus 5,00,000 Updated 15 Dec Email, statement Edit");
    expect(row(html, "Papa’s Magnus")).toContain("70,000 Updated 15 Dec Monthly statement");
    expect(row(html, "Club ITC")).toContain("Member 3,000 Updated 1 Dec Email Expiry not stated Not stated 24 months after you last earn or spend Edit");
  });
  it("a missing balance is a box to fill, and a real zero is a zero", () => {
    expect(html).toContain('aria-label="JAL balance"');
    expect(html).toContain('aria-label="HSBC Premier balance"');
    expect(row(html, "Aeroplan")).toContain("Star Alliance 0 Updated 1 Dec Email");
    expect(row(html, "Aeroplan")).not.toContain("not stated"); // nothing there to expire
  });
  it("doesn't repeat a status that is only the programme's name", () => expect(row(html, "KrisFlyer")).toMatch(/^KrisFlyer Star Alliance 60,000/));
});

describe("a family's accounts", () => {
  const data = { ...DATA, loyalty: [...DATA.loyalty, account("ka", "KrisFlyer", 20000, { owner: "Asha", points_expire_on: "2028-02-29" })] };
  const html = render({ data, expiries: [{ program: "krisflyer", asOf: "2026-12-01", batches: [{ on: "2027-05-31", amount: 2300 }] }] });
  it("sit in the same table under their owner's name, typed by hand, never with his emailed dates", () => {
    expect(row(html, "KrisFlyer Star")).toContain("2,300 on 31 May 2027");
    const asha = row(html, "Asha’s KrisFlyer");
    expect(asha).toContain("20,000 Updated 1 Dec You type it");
    expect(asha).toContain("29 Feb 2028");
    expect(asha).not.toContain("2,300");
  });
  it("the edit form says whose it is, only once there is a family", () => {
    expect(text(render({ data, editing: "account:ka" }))).toContain("Whose account Yours");
    expect(render({ data, editing: "account:ka" })).toMatch(/<option value="Asha" selected="">/);
    const alone = { ...DATA, cards: DATA.cards.filter((c) => !c.nickname) };
    expect(text(render({ data: alone, editing: "account:k" }))).not.toContain("Whose account");
  });
  it("a date worked out from the rule says so", () => {
    const worked = { ...DATA, loyalty: [account("i", "Club ITC", 3000, { program_type: "hotel", points_expire_on: "2028-08-31", expiry_worked_out: true })] };
    expect(row(render({ data: worked }), "Club ITC")).toContain("About 31 Aug 2028 24 months after you last earn or spend");
  });
});

describe("changing one in place", () => {
  it("opens the form inside its own row, filled in", () => {
    const html = render({ editing: "account:k" });
    expect(html).toContain('value="60,000"');
    expect(text(html)).toContain("Remove account");
    expect(html.match(/Remove account/g)).toHaveLength(1);
  });
  it("a card shows its saved balances, each removable", () => {
    const t = text(render({ editing: "card:m" }));
    expect(t).toMatch(/Saved balances 15 Dec 2026 5,00,000 .*Delete/);
  });
});

describe("what needs him", () => {
  it("is left out when nothing does", () => expect(text(render())).not.toContain("Needs you"));
  it("comes before the table, with the button that fixes each thing", () => {
    const t = text(render({ statements: [{ card_id: "m", closed_on: "2026-12-27" }],
      data: { ...DATA, expiring: [{ id: "miles:k", kind: "miles", label: "KrisFlyer", detail: null, expires_on: "2026-12-28", days: 0, amount: 60000, unit: "miles" }] } }));
    expect(t).toMatch(/Needs you KrisFlyer Some or all of your miles may expire today\. Update expiry Magnus has a newer statement, to 27 Dec 2026\. It’s locked, so it needs its password\. Unlock and update Account/);
  });
  it("says when the email check has a problem, and stays quiet when it hasn't", () => {
    expect(render()).not.toContain('role="alert"');
    expect(text(render({ email: { at: null, problem: "The daily check couldn’t open your mailbox." } }))).toContain("The daily check couldn’t open your mailbox.");
  });
});

describe("statements that need him", () => {
  const ICICI = { ...DATA, cards: [card("e", "icici_emeralde_private_metal")] };
  it("a card whose statements only add up asks for its first balance", () => {
    const t = text(render({ data: { ...ICICI, rewards: [] } }));
    expect(t).toContain("needs its balance typed once, from the bank's app. After that, each statement adds what you earned. Type balance".replace("bank's", "bank’s"));
    expect(t).not.toContain("is your last typed one");
  });
  it("a worked-out balance says about, on the row and in the note under the table", () => {
    const html = render({ data: { ...ICICI, rewards: [{ ...balance("e", 123200), notes: "About: 1,20,000 on 5 Oct 2026, plus 3,200 from statements since" }] } });
    expect(row(html, "Emeralde")).toContain("About 1,23,200 Updated 15 Dec You + statements");
    expect(html).toContain("about 1,23,200, change");
    expect(text(html)).toContain("A balance marked “about” is your last typed one plus what statements say you earned, so type it again after you redeem.");
  });
  it("a typed balance on the same card does not", () => {
    expect(text(render({ data: { ...ICICI, rewards: [balance("e", 123200)] } }))).not.toMatch(/About 1,23,200|is your last typed one/);
  });
  it("the password box says what the password is made of, and whose", () => {
    const hint = (product_key: string, owner: string | null) => text(renderToStaticMarkup(createElement(PasswordHint, { card: { product_key, last4: "7301", owner } })));
    expect(hint("axis_magnus_burgundy", "Papa")).toBe("First 4 letters of Papa’s name as printed on the card, in CAPITALS, then their birth day and month. Like RAVI0507 Or: The same 4 letters, then the card’s last 4 digits. Like RAVI7301");
    expect(hint("hsbc_travelone", null)).toContain("then the card’s last 6 digits. Like 050780123456");
  });
});

describe("tapping the figure in an opened statement", () => {
  const draw = (answer: Parameters<typeof PickPoints>[0]["answer"]) => renderToStaticMarkup(createElement(PickPoints, { card: pointsCards(DATA, NOW)[0], answer, onSaved: async () => {}, onCancel: () => {} }));
  it("offers the statement's own points lines, a balance never below zero, and a box for anything else", () => {
    const html = draw({ pick: "balance", base: null, statements: [{ closed_on: "2026-10-22", lines: [{ text: "Opening · Redeemed · Closing", figures: [] }, { text: "", figures: [40000, -500, 43100] }] }] });
    expect(text(html)).toBe("Tap your points balance in the statement to 22 Oct 2026. Opening · Redeemed · Closing 40,000 43,100 Save Cancel");
    expect(html).toContain('placeholder="Not listed? Type it"');
  });
  it("goes month by month when points are added up, and can take some back", () => {
    const t = text(draw({ pick: "earned", base: { balance: 1, as_of: "2026-10-01" }, statements: [{ closed_on: "2026-10-18", lines: [{ text: "Points earned", figures: [-500] }] }, { closed_on: "2026-11-18", lines: [] }] }));
    expect(t).toBe("Tap the points you earned in the statement to 18 Oct 2026 (1 of 2). Points earned -500 Next Cancel");
  });
  it("warns when a month in between has no email, and only then", () => {
    const answer = (as_of: string) => ({ pick: "earned" as const, base: { balance: 1, as_of }, statements: [{ closed_on: "2026-11-18", lines: [] }] });
    expect(text(draw(answer("2026-09-20")))).toContain("A month in between has no statement email, so the total may be low.");
    expect(text(draw(answer("2026-10-20")))).not.toContain("no statement email");
  });
  it("says so when no line mentions points", () => {
    expect(text(draw({ pick: "balance", base: null, statements: [{ closed_on: "2026-10-22", lines: [] }] }))).toContain("It opened, but no line in it mentions points.");
  });
});

describe("empty and missing", () => {
  it("no cards and no accounts: says where to start", () => {
    expect(text(render({ data: { ...DATA, cards: [], rewards: [], loyalty: [] } }))).toContain("No balances yet Add an airline or hotel account here. Card points appear once you add a card. Go to Cards");
  });
  it("asks for the setup step when the tables aren't there", () => {
    expect(text(render({ data: { ...DATA, perksTableMissing: true } }))).toContain("One-time setup needed for My points");
  });
});

describe("the transfer map", () => {
  const draw = (keys: string[], over: object = {}) => renderToStaticMarkup(createElement(TransferMap, {
    cards: mapCards(pointsCards({ cards: keys.map((k) => card(k, k)), rewards: [] }, NOW), NOW), rateChange: true, partner: null, onPartner: () => {}, onOpen: () => {}, onAddCard: () => {}, ...over }));
  const html = draw(["axis_magnus_burgundy", "hdfc_infinia"]), t = text(html);
  it("groups what a card reaches by alliance, in one fixed order", () => {
    const groups = [...html.matchAll(/data-group="(\w+)"/g)].map((m) => m[1]);
    expect(groups).toEqual(["star", "oneworld", "skyteam", "none", "hotel"]);
    expect(t).toMatch(/^Magnus reaches 28 partners/);
    expect(t).toContain("KrisFlyer 5:4");
    expect(t).toMatch(/Not from Magnus: .*Marriott/);
  });
  it("picking a partner shows which cards get there, and dims the rest", () => {
    const picked = draw(["axis_magnus_burgundy", "hdfc_infinia"], { partner: "marriott" });
    expect(text(picked)).toContain("1 of your 2 cards reaches Marriott Clear");
    expect(picked).toMatch(/data-card="axis_magnus_burgundy" aria-pressed="false" class="cardb {2}dim"/);
  });
  it("without a card that earns points, says what to do", () => expect(text(draw(["hdfc_swiggy"]))).toContain("No cards with points yet"));
  it("drops the January switch once it is January", () => {
    expect(t).toContain("From 1 January");
    expect(text(draw(["axis_magnus_burgundy"], { rateChange: false }))).not.toContain("From 1 January");
  });
});
