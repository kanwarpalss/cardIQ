import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { DealsData } from "@/lib/deals/load";
import { dedupKey } from "@/lib/deals/score";
import type { DealRun, StoredDeal } from "@/lib/deals/types";
import { scoreCards, sortOffers } from "@/lib/points/offers";
import { mapCards, pointsCards } from "@/lib/points/wallet";
import Deals, { AddDeal, OfferDetails } from "./Deals";

// Made-up offers and balances. The HDFC to Accor bonus is a fixture, so the
// arithmetic on his own cards can be read end to end.
const NOW = new Date("2026-11-09T06:30:00Z"); // 12:00 in India
const KEYS = ["hdfc_infinia", "axis_magnus_burgundy"];
const CARDS = mapCards(pointsCards({ cards: KEYS.map((k) => ({ id: k, product_key: k, nickname: null, last4: "1111" })), rewards: [] }, NOW), NOW);
const SCORED = scoreCards(KEYS);

let n = 0;
const deal = (over: Partial<StoredDeal>): StoredDeal => {
  const d: StoredDeal = {
    id: `d${++n}`, dedup_key: "", kind: "buy_points", program: "marriott",
    from_bank: null, from_program: null, from_other: null, bonus_pct: null, discount_pct: null,
    starts_on: null, ends_on: null, targeted: false, headline: "", evidence: "", evidence_verified: true,
    sources: [{ kind: "email", item_id: "1a1a768e21084950", origin: "Points for Marriott Bonvoy Marriott-Bonvoy@points-mail.com",
      title: "t", url: null, seen_at: "2026-11-04T16:07:48Z" }],
    first_seen_at: "2026-11-04T16:07:48Z", last_seen_at: "2026-11-04T16:07:48Z",
    ...over,
  };
  return { ...d, dedup_key: dedupKey(d) };
};
const blog: StoredDeal["sources"] = [{ kind: "blog", item_id: "https://example.com/finnair", origin: "A Points Blog", title: "t", url: "https://example.com/finnair", seen_at: "2026-11-04T15:15:27Z" }];

const OLD = deal({ headline: "Marriott Bonvoy: up to 50% bonus on bought points", bonus_pct: 50, ends_on: "2026-09-09",
  first_seen_at: "2026-08-05T11:33:00Z", last_seen_at: "2026-09-07T16:36:36Z", targeted: true });
const MARRIOTT = deal({ headline: "Marriott Bonvoy: up to 55% bonus on bought points", bonus_pct: 55, ends_on: "2026-11-23",
  first_seen_at: "2026-10-14T15:08:55Z", evidence: "Get up to 55% bonus points when you buy" });
const FINNAIR = deal({ headline: "Finnair Plus: 50% off buying Avios", program: "finnair", discount_pct: 50, sources: blog,
  first_seen_at: "2026-11-04T15:15:27Z", last_seen_at: "2026-11-04T15:15:27Z", evidence_verified: false, evidence: "half price" });
const IHG = deal({ headline: "IHG: up to 100% bonus on bought points", program: "ihg", bonus_pct: 100, ends_on: "2026-11-10" });
const ACCOR = deal({ kind: "transfer_bonus", headline: "HDFC to Accor: 30% transfer bonus", program: "accor", from_bank: "hdfc", bonus_pct: 30, ends_on: "2026-11-30" });
const JAL = deal({ kind: "transfer_bonus", headline: "JAL: 30% bonus from HeyMax", program: "jal", from_other: "HeyMax", bonus_pct: 30, ends_on: "2026-11-30" });
const ENDED = deal({ kind: "transfer_bonus", headline: "Accor: 50% bonus converting KrisFlyer miles", program: "accor", from_program: "krisflyer",
  bonus_pct: 50, ends_on: "2026-09-30", first_seen_at: "2026-09-09T11:02:59Z", last_seen_at: "2026-09-30T00:00:00Z" });
const DEALS = [OLD, MARRIOTT, FINNAIR, IHG, ACCOR, JAL, ENDED];

const RUN_OK: DealRun = { started_at: "2026-11-09T03:00:00Z", finished_at: "2026-11-09T03:01:20Z", ok: true, summary: "Checked 476 emails and 44 blog posts" };

const render = (over: Partial<DealsData> = {}, rateChange = false) => renderToStaticMarkup(createElement(Deals, {
  deals: { deals: DEALS, runs: [RUN_OK], tableMissing: false, error: null, ...over }, cards: CARDS, scoreCards: SCORED, held: { marriott: 23456 }, now: NOW,
  rateChange, onSave: async () => null, onDelete: async () => null, onMap: () => {},
}));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const details = (d: StoredDeal, deals = DEALS) => {
  const s = sortOffers(deals, SCORED, NOW.getTime());
  const o = [...s.live, ...s.other, ...s.ended].find((x) => x.d.id === d.id)!;
  const html = renderToStaticMarkup(createElement(OfferDetails, { o, held: d.program === "marriott" ? 23456 : undefined, onDelete: () => {} }));
  return { html, t: text(html) };
};

describe("the list", () => {
  const html = render(), t = text(html);
  const rows = html.split(/(?=<button type="button" class="row deal")/).slice(1).map((r) => text(r.split("</button>")[0]));

  it("one line an offer: programme, offer, what it means for him, when it ends; soonest first", () => {
    expect(rows.slice(0, 4)).toEqual([
      "IHG Up to 100% extra on bought points Infinia moves here at 1:1, no cash needed Ends 10 Nov 2026",
      "Marriott Up to 55% extra on bought points Infinia moves here at 2:1, no cash needed Ends 23 Nov 2026",
      "Accor 30% extra on points moved from HDFC 1,00,000 Infinia points become 65,000 points, not 50,000 Ends 30 Nov 2026",
      "Finnair 50% off bought Avios Infinia moves here at 1:1, no cash needed Not stated",
    ]);
  });
  it("folds away what isn't for his cards and what has ended, and drops anything older than 60 days", () => {
    expect(t).toContain("Not for your cards 1");
    expect(t).toContain("Ended in the last 60 days 1");
    expect(t.indexOf("moved from HeyMax")).toBeGreaterThan(t.indexOf("Not for your cards"));
    expect(html).not.toMatch(/<details[^>]* open/);
    expect(t).not.toContain("Up to 50% extra"); // last seen in early September
  });
  it("keeps the job's own statistics out of the way", () => {
    expect(t).toContain("From your inbox and points blogs. Last checked 3 hours ago.");
    expect(t).not.toContain("476 emails");
  });
  it("offers a kind filter only when there are two kinds", () => {
    expect(t).toContain("All Transfer bonuses Points on sale");
    expect(text(render({ deals: [IHG, MARRIOTT] }))).not.toContain("Transfer bonuses");
  });
});

describe("one offer opened", () => {
  it("HDFC to Accor: 2:1, then 30% on top, and no Axis card on an HDFC bonus", () => {
    const { t } = details(ACCOR);
    expect(t).toContain("21 days left.");
    expect(t).toContain("Infinia: 1,00,000 points become 50,000 points normally, 65,000 with the 30% bonus.");
    expect(t).not.toContain("Magnus");
  });
  it("Marriott 55%: judged against the earlier 50%, with his balance, the quote and the email", () => {
    const { html, t } = details(MARRIOTT);
    expect(t).toContain("Best yet. Beats the best of 1 earlier offer since Aug 2026 (was 50%).");
    expect(t).toContain("You have 23,456 points.");
    expect(t).toContain("“Get up to 55% bonus points when you buy”");
    expect(t).toContain("Email from Points for Marriott Bonvoy, 4 Nov 2026");
    expect(html).toContain('href="https://mail.google.com/mail/u/0/#all/1a1a768e21084950"');
    expect(t).not.toContain("Delete");
  });
  it("says in words when it is blog-only, unmatched, or has no end date", () => {
    const { t } = details(FINNAIR);
    expect(t).toContain("It’s from a blog and hasn’t reached your inbox");
    expect(t).toContain("The quote couldn’t be matched to the source word for word");
    expect(t).toContain("No end date was given, so check it before you act.");
    expect(details(IHG).t).toContain("Ends tomorrow.");
  });
  it("lists the other report of a sale it stands in for", () => {
    const twin = deal({ headline: "IHG: 100% bonus", program: "ihg", bonus_pct: 100, ends_on: "2026-11-11" });
    expect(details(IHG, [...DEALS, twin]).t).toContain("Also reported as: 100% extra on bought points, until 11 Nov 2026.");
  });
  it("one he added shows his note and link, and only that one can be deleted", () => {
    const mine = deal({ headline: "Hilton Honors: 40% bonus on bought points", program: "hilton", bonus_pct: 40, ends_on: "2026-11-20", evidence: "App only",
      sources: [{ kind: "manual", item_id: "m1", origin: "You", title: "t", url: "https://hilton.com/buy", seen_at: "2026-11-09T05:00:00Z" }] });
    const { html, t } = details(mine, [...DEALS, mine]);
    expect(t).toContain("Your note: app only");
    expect(t).toContain("Added by you, 9 Nov 2026 Delete");
    expect(html).toContain('href="https://hilton.com/buy"');
    expect(t).not.toMatch(/blog|word for word/);
  });
});

describe("when something is missing", () => {
  it("a failed daily check says so, with its reason", () => {
    expect(text(render({ runs: [{ ...RUN_OK, ok: false, summary: "Failed: no Gmail app password" }, RUN_OK] }))).toContain("Last check failed 3 hours ago: no Gmail app password");
  });
  it("an empty list says so and still offers Add", () => {
    const t = text(render({ deals: [] }));
    expect(t).toContain("No offers you can use right now");
    expect(t).toContain("Add a deal");
  });
  it("deals that couldn't load are never reported as no deals", () => {
    const t = text(render({ deals: [], runs: [], error: "network" }, true));
    expect(t).not.toMatch(/No offers|hasn't run/);
    expect(t).toContain("Magnus transfers cost up to twice as much"); // what it does know stays
  });
  it("a failed refresh keeps the offers already on screen", () => {
    expect(text(render({ error: "network" }))).toContain("Up to 100% extra on bought points");
  });
  it("asks for migration 024 when the tables don't exist", () => {
    expect(text(render({ deals: [], runs: [], tableMissing: true }))).toContain("supabase/migrations/024_deals.sql");
  });
});

it("the January change leads with what one trip costs now and after", () => {
  const t = text(render({}, true));
  expect(t).toMatch(/56,250 EDGE for 45,000 KrisFlyer, now 1,12,500 from 1 January/);
  expect(t.indexOf("56,250")).toBeLessThan(t.indexOf("Offers running now"));
  expect(text(render())).not.toContain("1,12,500");
});

it("the Add form offers every programme under its alliance", () => {
  const html = renderToStaticMarkup(createElement(AddDeal, { scoreCards: SCORED, onSave: async () => null }));
  expect(text(html)).toContain("Points on sale Transfer bonus");
  expect(html).toContain('<optgroup label="Star Alliance">');
  expect(html).toContain('<option value="marriott">Marriott</option>');
  expect(text(html)).toContain("Save deal");
});
