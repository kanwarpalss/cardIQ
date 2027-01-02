import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { VoucherLimitsPayload } from "@/lib/voucher-limits/load";
import { monthUsage, type LimitCharge } from "@/lib/voucher-limits/limits";
import { VOUCHER_LIMITS } from "@/lib/voucher-limits/rules";

const resource = vi.hoisted(() => ({ value: { data: null as unknown, loading: false, error: null as string | null } }));
vi.mock("@/lib/voucher-limits-cache", () => ({ useVoucherLimits: () => resource.value, refreshVoucherLimits: vi.fn() }));
import VoucherRoom, { MonthlyVoucherRoom, VoucherRoomLine } from "./VoucherRoom";
import { PortalRoomLeft } from "./PortalBonusPanels";

// Made-up purchases.
const charge = (id: string, day: string, bonus: number, p: Partial<LimitCharge> = {}): LimitCharge => ({
  id, day, at: `${day}T06:00:00Z`, kind: "voucher", label: "Voucher", detail: "Starbucks", times: 5, amount: 3_000, refunded: 0, base: 100, bonus, note: null, ...p,
});
const payload = (infinia: LimitCharge[], epm: LimitCharge[] = [], p: Partial<VoucherLimitsPayload> = {}): VoucherLimitsPayload => ({
  cards: [
    { id: "i", last4: "0001", nickname: "Infinia", product_key: "hdfc_infinia", charges: infinia, looseRefunds: [] },
    { id: "e", last4: "0002", nickname: "EPM", product_key: "icici_emeralde_private_metal", charges: epm, looseRefunds: [] },
  ],
  others: [{ id: "a", nickname: "Magnus", product_key: "axis_magnus_burgundy" }], last_sync: "2026-12-27T05:00:00Z", ...p,
});
const show = (data: unknown, view: typeof VoucherRoom | typeof VoucherRoomLine = VoucherRoom) => {
  resource.value = { data, loading: data === null, error: null };
  return renderToStaticMarkup(createElement(view as typeof VoucherRoomLine, { onOpen: vi.fn() })).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
};
beforeEach(() => { vi.useFakeTimers({ now: new Date("2026-12-27T06:00:00Z") }); });
afterEach(() => { vi.useRealTimers(); });

const plain = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

describe("This month", () => {
  it("shows three purchase rows that, with any other portal purchases, add up to the headline", () => {
    const text = show(payload([
      charge("a", "2026-12-05", 400, { voucherCount: 3 }),
      charge("b", "2026-12-06", 600, { kind: "flight", label: "Flight", amount: 4_650, refunded: 150 }),
      charge("c", "2026-12-07", 200, { kind: "shopping", label: "Example", detail: null, amount: 1_500 }),
      charge("d", "2026-12-08", 0, { kind: "train", label: "Refunded train", detail: null, refunded: 3_000 }),
    ]));
    expect(text).toContain("1,200 of 15,000 Estimated bonus points earned");
    expect(text).toContain("Purchase Spent Bonus pts Vouchers 3 bought ₹3,000 400 Flights 1 purchase ₹4,500 600 Hotels ₹0 0 "
      // A purchase that earned nothing is listed underneath, not named as a source of points.
      + "Plus 200 pts from Example Refunded train 8 Dec");
  });
  it("leaves room, daily limits and the calculator to the other view", () => {
    expect(show(payload([charge("a", "2026-12-05", 400)]))).not.toMatch(/Buying|Check a purchase|Today’s limit|Spend left|points left|Plus /);
  });
  it("distinguishes an unknown voucher count from a month without purchases", () => {
    expect(show(payload([charge("a", "2026-12-05", 400)])))
      .toContain("Vouchers 1 purchase, voucher count unknown ₹3,000 400");
    expect(show(payload([]))).toContain("Vouchers ₹0 0 Flights ₹0 0 Hotels ₹0 0");
  });
  it("says so on the row when a limit cut the bonus, and only then", () => {
    const over = [charge("a", "2026-12-05", 2_900, { voucherCount: 1 }), charge("b", "2026-12-06", 400, { voucherCount: 1 })];
    expect(show(payload(over))).toContain("Vouchers 2 bought Limit reached ₹6,000 3,000");
    expect(show(payload(over.slice(0, 1)))).not.toContain("Limit reached");
  });
  it("reports a failure in one line, with no numbers", () => {
    const text = show({ error: "Couldn’t load your portal purchases. Please retry." });
    expect(text).toBe("Couldn’t load your portal purchases. Please retry. Retry Hide");
  });
  it("shows no made-up room while loading and explains an empty Limits view", () => {
    expect(show(null)).toBe("Loading portal bonuses…");
    expect(show({ cards: [], others: [], last_sync: null })).toBe("No tracked portal bonuses for your current cards.");
  });
});

describe("Room left", () => {
  const markup = (which: "infinia" | "epm", charges: LimitCharge[], { month = "2026-12", amount = "400" } = {}) => {
    const card = which === "infinia" ? payload(charges).cards[0] : payload([], charges).cards[1];
    const spec = VOUCHER_LIMITS[card.product_key];
    return renderToStaticMarkup(createElement(PortalRoomLeft, {
      item: { card, spec, usage: monthUsage(spec, card.charges, month)! }, today: "2026-12-27",
      resets: month === "2026-12" ? "1 Jan" : null, amount, onAmount: vi.fn(),
    }));
  };
  const daily = [charge("a", "2026-12-27", 10_000, { times: 6 })];

  it("ties each amount to its points, and names Infinia’s separate voucher limit", () => {
    // 3,000 a month for vouchers, inside 15,000 for everything.
    const text = plain(markup("infinia", [charge("a", "2026-12-05", 2_000), charge("b", "2026-12-06", 1_000, { kind: "flight" })]));
    expect(text).toContain("12,000 of 15,000 Bonus points left until 1 Jan");
    expect(text).toContain("At full bonus Spend left Bonus pts Vouchers 5×, up to 3,000 pts ₹7,500 1,000 "
      + "Flights 5× points ₹90,000 12,000 Hotels 10× points ₹39,900 12,000 Don’t add these up: all three use the same 12,000 points.");
    expect(text).not.toContain("Today’s limit");
  });
  it("shows a card with one shared limit without inventing a voucher limit", () => {
    const text = plain(markup("epm", daily));
    expect(text).toContain("Vouchers 6× points ₹53,200 8,000 Flights 6× points ₹53,200 8,000 Hotels 12× points ₹24,200 8,000");
  });
  it("keeps the daily limit and the calculator folded", () => {
    const html = markup("epm", daily);
    expect(html).not.toMatch(/<details[^>]* open/);
    expect(plain(html)).toContain("Today’s limit 10,000 of 10,000 bonus points earned today. Spend left today at full bonus: Vouchers ₹0 Flights ₹0 Hotels ₹0 Check a purchase");
    expect(plain(html)).toContain("About 12 points , 0 of them bonus");
  });
  it("asks for a usable amount instead of estimating a wrong one", () => {
    expect(plain(markup("epm", daily, { amount: "12,34" }))).toContain("Enter an amount like 10,000.");
    expect(plain(markup("epm", daily, { amount: "" }))).not.toMatch(/Enter an amount|About/);
  });
  it("says nothing about adding up once no bonus is left", () => {
    const text = plain(markup("infinia", [charge("a", "2026-12-05", 15_000, { kind: "flight" })]));
    expect(text).toContain("0 of 15,000 Bonus points left until 1 Jan");
    expect(text).not.toContain("Don’t add these up");
  });
  it("omits today's limit and the calculator for a month that is over", () => {
    const html = markup("epm", [charge("a", "2026-11-27", 10_000, { times: 6 })], { month: "2026-11" });
    expect(plain(html)).toContain("8,000 of 18,000 Bonus points left unused");
    expect(html).not.toMatch(/Today’s limit|Check a purchase|<input/);
  });
});

describe("the line on Home", () => {
  it("matches the Vouchers screen", () => {
    expect(show(payload([charge("a", "2026-12-05", 2_000)]), VoucherRoomLine)).toBe("Portal bonuses this month Infinia 2,000 of 15,000 pts EPM 0 of 18,000 pts →");
  });
  it("uses the new month at midnight in India", () => {
    const data = payload([], [charge("a", "2026-12-31", 10_000, { times: 6 })]);
    vi.setSystemTime(new Date("2026-12-31T18:29:59.999Z"));
    expect(show(data, VoucherRoomLine)).toContain("EPM 10,000 of 18,000 pts");
    vi.setSystemTime(new Date("2026-12-31T18:30:00.000Z"));
    expect(show(data, VoucherRoomLine)).toContain("EPM 0 of 18,000 pts");
  });
  it("stays silent without an answer", () => {
    expect(show(null, VoucherRoomLine)).toBe("");
    expect(show({ error: "x" }, VoucherRoomLine)).toBe("");
  });
});

describe("monthly room in the wallet", () => {
  it("shows monthly room immediately while the same card has exhausted the daily cap", () => {
    const data = payload([], [charge("a", "2026-12-27", 10_000, { times: 6 })]);
    expect(show(data, MonthlyVoucherRoom)).toBe("Voucher spend left at full bonus · Dec Infinia ₹22,500 EPM ₹53,200 Room left →");
    expect(show(data, VoucherRoomLine)).toContain("EPM 10,000 of 18,000 pts");
  });

  it("keeps the failed amount hidden and offers retry", () => {
    expect(show({ error: "unavailable" }, MonthlyVoucherRoom))
      .toBe("Voucher spend left at full bonus · Dec Couldn’t load monthly bonus room. Hide Retry monthly limits");
  });
});
