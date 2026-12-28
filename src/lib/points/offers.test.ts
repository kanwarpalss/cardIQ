import { describe, expect, it } from "vitest";
import { offerLine } from "@/lib/deals/display";
import { dedupKey } from "@/lib/deals/score";
import type { StoredDeal } from "@/lib/deals/types";
import type { RedemptionCard } from "@/lib/redemptions-data";
import { AXIS_TRANSFER_CUTOVER } from "@/lib/transfer-partners/cards";
import { forYou, planOffers, rateChangeCost, scoreCards, sortOffers } from "./offers";
import { mapCards, pointsCards } from "./wallet";

const NOW = new Date("2026-12-28T06:00:00Z");
const KEYS = ["axis_magnus_burgundy", "hdfc_infinia"];
const cardsAt = (now: Date, keys = KEYS) => mapCards(pointsCards({ cards: keys.map((k): RedemptionCard => ({ id: k, product_key: k, nickname: null, last4: "1111" })), rewards: [] }, now), now);

let n = 0;
const deal = (over: Partial<StoredDeal>): StoredDeal => {
  const d: StoredDeal = {
    id: `d${++n}`, dedup_key: "", kind: "buy_points", program: "hilton", from_bank: null, from_program: null, from_other: null, bonus_pct: null,
    discount_pct: null, starts_on: null, ends_on: "2026-12-31", targeted: false, headline: "Hilton Honors: a sale", evidence: "", evidence_verified: true,
    sources: [{ kind: "blog", item_id: "x", origin: "A blog", title: "t", url: "https://example.com", seen_at: "2026-12-20T00:00:00Z" }],
    first_seen_at: "2026-12-20T00:00:00Z", last_seen_at: "2026-12-27T00:00:00Z", ...over,
  };
  return { ...d, dedup_key: dedupKey(d) };
};
const sort = (deals: StoredDeal[]) => sortOffers(deals, scoreCards(KEYS), NOW.getTime());
const live = (...deals: StoredDeal[]) => sort(deals).live.map((o) => [o.d.id, o.also.map((d) => d.id)]);

describe("one sale, one row", () => {
  it("folds the same sale dated a day apart by another source, keeping the earlier end", () => {
    const a = deal({ bonus_pct: 120, ends_on: "2026-12-31" }), b = deal({ bonus_pct: 120, ends_on: "2027-01-01" });
    expect(live(a, b)).toEqual([[a.id, [b.id]]]);
    expect(live(b, a)).toEqual([[a.id, [b.id]]]);
  });
  it("folds a weaker offer that ends no later than the better one", () => {
    const better = deal({ bonus_pct: 60 }), weaker = deal({ bonus_pct: 50 });
    expect(live(weaker, better)).toEqual([[better.id, [weaker.id]]]);
  });
  it("keeps a weaker offer that outlasts the better one", () => {
    expect(live(deal({ bonus_pct: 60, ends_on: "2026-12-31" }), deal({ bonus_pct: 50, ends_on: "2027-01-15" }))).toHaveLength(2);
  });
  it("never hides an offer behind one he may not get, or can't use yet", () => {
    expect(live(deal({ bonus_pct: 60, targeted: true }), deal({ bonus_pct: 50 }))).toHaveLength(2);
    expect(live(deal({ bonus_pct: 60, starts_on: "2026-12-30" }), deal({ bonus_pct: 50 }))).toHaveLength(2);
  });
  it("keeps different programmes, kinds, senders, open-ended offers and his own apart", () => {
    const mine = deal({ bonus_pct: 40, sources: [{ kind: "manual", item_id: "m", origin: "You", title: "t", url: null, seen_at: "2026-12-20T00:00:00Z" }] });
    const rows = live(deal({ bonus_pct: 60 }), deal({ bonus_pct: 60, program: "ihg" }), deal({ bonus_pct: 30, kind: "transfer_bonus", from_bank: "axis" }),
      deal({ bonus_pct: 20, kind: "transfer_bonus", program: "accor", from_bank: "hdfc" }), deal({ bonus_pct: 50, ends_on: null }), deal({ headline: "Hilton Honors: status points on sale" }), mine);
    expect(rows).toHaveLength(7);
    expect(rows.every(([, also]) => !also.length)).toBe(true);
  });
});

describe("which list an offer lands in", () => {
  it("his, someone else's, just ended, and long gone", () => {
    const s = sort([deal({ bonus_pct: 10 }), deal({ kind: "transfer_bonus", bonus_pct: 30, from_bank: "amex" }), deal({ bonus_pct: 20, ends_on: "2026-12-10" }),
      deal({ bonus_pct: 20, ends_on: "2026-09-10", last_seen_at: "2026-09-10T00:00:00Z" })]);
    expect([s.live.length, s.other.length, s.ended.length]).toEqual([1, 1, 1]);
  });
});

describe("what an offer means for him", () => {
  const cards = cardsAt(NOW);
  const means = (d: StoredDeal) => { const s = sort([d]); const o = [...s.live, ...s.other][0]; return forYou(o.d, o.a, cards); };
  it("a sale: the card that gets there without cash, or that none does", () => {
    expect(means(deal({ bonus_pct: 100 }))).toBe("Magnus moves here at 5:4, no cash needed");
    expect(means(deal({ bonus_pct: 80, program: "virgin" }))).toBe("None of your cards move here, so buying is the way in");
  });
  it("a transfer bonus: the sum done on his own card", () => {
    // Infinia to Accor is 2:1: 1,00,000 become 50,000, and 65,000 with 30% extra.
    expect(means(deal({ kind: "transfer_bonus", program: "accor", from_bank: "hdfc", bonus_pct: 30 }))).toBe("1,00,000 Infinia points become 65,000 points, not 50,000");
  });
  it("claims nothing when the offer states no figure", () => {
    expect(means(deal({ headline: "IHG: buy status points", program: "ihg" }))).toBe("Read the offer first, it doesn’t give a rate");
  });
});

describe("the offer in a few words", () => {
  it.each([
    [{ bonus_pct: 55, headline: "Marriott: up to 55% bonus" }, "Up to 55% extra on bought points"],
    [{ bonus_pct: 60, headline: "Radisson: 60% bonus" }, "60% extra on bought points"],
    [{ discount_pct: 50, program: "finnair" as const, headline: "Finnair: half price" }, "50% off bought Avios"],
    [{ bonus_pct: 30, kind: "transfer_bonus" as const, from_bank: "hdfc" as const, headline: "30% bonus" }, "30% extra on points moved from HDFC"],
    [{ bonus_pct: 10, kind: "transfer_bonus" as const, headline: "10% bonus" }, "10% extra on points moved from partners"],
    [{ headline: "IHG One Rewards: buy status points until 30 December" }, "Buy status points until 30 December"],
  ])("%o", (over, line) => expect(offerLine(deal(over))).toBe(line));
});

describe("offers mentioned in Plan", () => {
  it("only a bonus that one of his cards gets, worded with its end", () => {
    const { live: rows } = sort([deal({ kind: "transfer_bonus", program: "accor", from_bank: "hdfc", bonus_pct: 30 }), deal({ bonus_pct: 100, program: "ihg" })]);
    expect(planOffers(rows)).toEqual({ accor: "HDFC points moved to Accor earn 30% extra until 31 Dec 2026, so you may need fewer than shown." });
  });
});

describe("what waiting for January costs", () => {
  it("prices the same miles at both rates: 5:4 now, 5:2 after", () => {
    // 45,000 miles take 56,250 EDGE at 5:4 and 1,12,500 at 5:2.
    expect(rateChangeCost(cardsAt(NOW))).toMatchObject({ program: "krisflyer", units: 45000, now: 56250, later: 112500 });
  });
  it("has nothing to say once the new rates are here, or without the card", () => {
    expect(rateChangeCost(cardsAt(new Date(AXIS_TRANSFER_CUTOVER)))).toBeNull();
    expect(rateChangeCost(cardsAt(NOW, ["hdfc_infinia"]))).toBeNull();
  });
});
