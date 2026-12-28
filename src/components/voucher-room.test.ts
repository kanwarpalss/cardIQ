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

describe("This month", () => {
  it("shows only three purchase categories by default and identifies other usage inside the shared total", () => {
    const text = show(payload([
      charge("a", "2026-12-05", 400, { voucherCount: 3 }),
      charge("b", "2026-12-06", 600, { kind: "flight", amount: 4_650, refunded: 150 }),
      charge("c", "2026-12-07", 200, { kind: "shopping", label: "Example", amount: 1_500 }),
    ]));
    expect(text).toContain("1,200 / 15,000 Estimated bonus points used Includes 200 pts from other portal purchases");
    expect(text).toMatch(/Purchase Spent Bonus pts Vouchers 3 bought ₹3,000 400 .*Flights 1 purchase ₹4,500 600 .*Hotels None recorded — —/);
    expect(text).not.toMatch(/Purchase type|Check a purchase amount|Today’s limits and calculator|Bonus points left this month/);
  });
  it("distinguishes an unknown voucher count from a month without purchases", () => {
    expect(show(payload([charge("a", "2026-12-05", 400)])))
      .toContain("Vouchers 1 purchase · voucher count unknown ₹3,000 400");
    expect(show(payload([]))).toContain("Vouchers None recorded — —");
  });
  it("reports a failure in one line, with no numbers", () => {
    const text = show({ error: "Couldn’t load your portal purchases. Please retry." });
    expect(text).toBe("Couldn’t load your portal purchases. Please retry. Retry");
  });
  it("shows no made-up room while loading and explains an empty Limits view", () => {
    expect(show(null)).toBe("Loading portal bonuses…");
    expect(show({ cards: [], others: [], last_sync: null })).toContain("No tracked portal bonuses for your current cards.");
  });
});

describe("Room left", () => {
  const card = payload([], [charge("a", "2026-12-27", 10_000, { times: 6 })]).cards[1];
  const spec = VOUCHER_LIMITS[card.product_key];
  const usage = monthUsage(spec, card.charges, "2026-12")!;
  const markup = (current: boolean) => renderToStaticMarkup(createElement(PortalRoomLeft, {
    item: { card, spec, usage }, today: "2026-12-27", current, amount: "400", onAmount: vi.fn(),
  }));
  it("shows shared monthly amounts and puts today and the calculator in a closed disclosure", () => {
    const html = markup(true);
    expect(html).toMatch(/<details class="disclosure-panel"><summary[^>]*>Today’s limits and calculator/);
    const text = html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
    expect(text).toContain("Vouchers ₹53,200 Flights ₹53,200 Hotels ₹24,200 These amounts share one monthly limit.");
    expect(text).toContain("Vouchers at full bonus today ₹0 Flights at full bonus today ₹0 Hotels at full bonus today ₹0");
    expect(text).toContain("12 estimated points · 0 bonus");
  });
  it("omits today's cap and calculator for a historical month", () => {
    expect(markup(false)).not.toMatch(/calculator|shared bonus points used today|<input/);
  });
});

describe("the line on Home", () => {
  it("matches the Vouchers screen", () => {
    expect(show(payload([charge("a", "2026-12-05", 2_000)]), VoucherRoomLine)).toBe("Portal bonuses this month Infinia 2,000 / 15,000 pts used EPM 0 / 18,000 pts used →");
  });
  it("uses the new month at midnight in India", () => {
    const data = payload([], [charge("a", "2026-12-31", 10_000, { times: 6 })]);
    vi.setSystemTime(new Date("2026-12-31T18:29:59.999Z"));
    expect(show(data, VoucherRoomLine)).toContain("EPM 10,000 / 18,000 pts used");
    vi.setSystemTime(new Date("2026-12-31T18:30:00.000Z"));
    expect(show(data, VoucherRoomLine)).toContain("EPM 0 / 18,000 pts used");
  });
  it("stays silent without an answer", () => {
    expect(show(null, VoucherRoomLine)).toBe("");
    expect(show({ error: "x" }, VoucherRoomLine)).toBe("");
  });
});

describe("monthly room in the wallet", () => {
  it("shows monthly room immediately while the same card has exhausted the daily cap", () => {
    const data = payload([], [charge("a", "2026-12-27", 10_000, { times: 6 })]);
    expect(show(data, MonthlyVoucherRoom)).toBe("Voucher spend left at full bonus · Dec Infinia ₹22,500 EPM ₹53,200 Portal bonuses →");
    expect(show(data, VoucherRoomLine)).toContain("EPM 10,000 / 18,000 pts used");
  });

  it("keeps the failed amount hidden and offers retry", () => {
    expect(show({ error: "unavailable" }, MonthlyVoucherRoom))
      .toBe("Voucher spend left at full bonus · Dec Couldn’t load monthly bonus room. Retry monthly limits");
  });
});
