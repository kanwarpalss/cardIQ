import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { VoucherLimitsPayload } from "@/lib/voucher-limits/load";
import type { LimitCharge } from "@/lib/voucher-limits/limits";

const resource = vi.hoisted(() => ({ value: { data: null as unknown, loading: false, error: null as string | null } }));
vi.mock("@/lib/voucher-limits-cache", () => ({ useVoucherLimits: () => resource.value, refreshVoucherLimits: vi.fn() }));
import VoucherRoom, { MonthlyVoucherRoom, VoucherRoomLine } from "./VoucherRoom";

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

describe("Can I buy more?", () => {
  it("leads with the rupees left today and identifies a separate monthly cap", () => {
    const text = show(payload([charge("a", "2026-12-05", 2_000)]));
    expect(text).toContain("₹7,500 at the full 5X rate today on eligible Gyftr vouchers on SmartBuy.");
    expect(text).toContain("₹66,600 at the full 6X rate today on eligible iShop vouchers. ₹1,20,000 of monthly room before the daily limit.");
    expect(text).toContain("No bonus on InstaDeals.");
    expect(text).toContain("No bonus on Amazon Pay, Swiggy, Kalyan Jewellers, Tanishq and Reliance Jewels.");
    expect(text).toContain("Estimates use calendar months in India. Monthly reset on 1 Jan, in 5 days. Last card alert sync 27 Dec, 10:30 am IST.");
    expect(text).toMatch(/Voucher bonus 2,000 of 3,000 .*All SmartBuy bonus 2,000 of 15,000 .*All iShop bonus 0 of 18,000/);
  });
  it("shows zero at the full rate when a monthly limit is reached", () => {
    const text = show(payload([charge("a", "2026-12-05", 3_000)]));
    expect(text).toContain("₹0 at the full 5X rate today on eligible Gyftr vouchers on SmartBuy.");
  });
  it("shows zero today alongside positive monthly room on the same card", () => {
    const text = show(payload([], [charge("a", "2026-12-27", 10_000, { times: 6 })]));
    expect(text).toContain("EPM ••0002 ₹0 at the full 6X rate today on eligible iShop vouchers. ₹53,200 of monthly room before the daily limit.");
  });
  it("compares cards for the amount in the box and names the better one", () => {
    const text = show(payload([charge("a", "2026-12-05", 2_900)])); // room for ₹750; the box starts at 10,000
    expect(text).toMatch(/EPM Most points 1,800 points ₹10,000 at 6X/);
    expect(text).toMatch(/Infinia 430 points ₹750 at 5X · ₹9,150 at the ordinary rate · ₹100 earns no points/);
  });
  it("explains cards that earn nothing on vouchers", () => {
    expect(show(payload([]))).toContain("Magnus: gift cards have earned no points since 28 August 2026.");
  });
  it("reports a failure in one line, with no numbers", () => {
    const text = show({ error: "Couldn’t load your voucher purchases. Please retry." });
    expect(text).toBe("Can I buy more? Couldn’t load your voucher purchases. Please retry. Retry");
  });
  it("shows no made-up room while loading and explains an empty Limits view", () => {
    expect(show(null)).toBe("Can I buy more? Working out your limits…");
    expect(show({ cards: [], others: [], last_sync: null })).toContain("There are no voucher bonus limits to show for your current cards.");
  });
});

describe("the line on Home", () => {
  it("matches the Vouchers screen", () => {
    expect(show(payload([charge("a", "2026-12-05", 2_000)]), VoucherRoomLine)).toBe("Estimated voucher spend at full bonus today Infinia ₹7,500 EPM ₹66,600 →");
  });
  it("uses today's limit before and after midnight in India", () => {
    const data = payload([], [charge("a", "2026-12-27", 10_000, { times: 6 })]);
    vi.setSystemTime(new Date("2026-12-27T18:29:59.999Z"));
    expect(show(data, VoucherRoomLine)).toContain("EPM ₹0");
    vi.setSystemTime(new Date("2026-12-27T18:30:00.000Z"));
    expect(show(data, VoucherRoomLine)).toContain("EPM ₹53,200");
  });
  it("stays silent without an answer", () => {
    expect(show(null, VoucherRoomLine)).toBe("");
    expect(show({ error: "x" }, VoucherRoomLine)).toBe("");
  });
});

describe("monthly room in the wallet", () => {
  it("shows monthly room immediately while the same card has exhausted the daily cap", () => {
    const data = payload([], [charge("a", "2026-12-27", 10_000, { times: 6 })]);
    expect(show(data, MonthlyVoucherRoom)).toBe("Dec voucher bonus room Infinia ₹22,500 EPM ₹53,200 Estimated full-rate spend this month, before any daily limit. Can I buy more? →");
    expect(show(data, VoucherRoomLine)).toContain("EPM ₹0");
  });

  it("keeps the failed amount hidden and offers retry", () => {
    expect(show({ error: "unavailable" }, MonthlyVoucherRoom))
      .toBe("Dec voucher bonus room Couldn’t load monthly bonus room. Retry monthly limits");
  });
});
