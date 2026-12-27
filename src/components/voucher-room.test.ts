import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { VoucherLimitsPayload } from "@/lib/voucher-limits/load";
import type { LimitCharge } from "@/lib/voucher-limits/limits";

const resource = vi.hoisted(() => ({ value: { data: null as unknown, loading: false, error: null as string | null } }));
vi.mock("@/lib/voucher-limits-cache", () => ({ useVoucherLimits: () => resource.value, refreshVoucherLimits: vi.fn() }));
import VoucherRoom, { VoucherRoomLine } from "./VoucherRoom";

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
  it("leads with the rupees left, the verdict and when it resets", () => {
    const text = show(payload([charge("a", "2026-12-05", 2_000)]));
    expect(text).toContain("₹7,500 more in Gyftr vouchers on SmartBuy still earns 5X.");
    expect(text).toContain("Yes, a little");
    expect(text).toContain("₹1,20,000 more in iShop vouchers still earns 6X. Up to ₹66,600 of it today.");
    expect(text).toContain("Yes, plenty");
    expect(text).toContain("No bonus on InstaDeals.");
    expect(text).toContain("No bonus on Amazon Pay, Swiggy, Kalyan Jewellers, Tanishq and Reliance Jewels.");
    expect(text).toContain("Limits reset on 1 Jan, in 5 days. Counts purchases up to 27 Dec, 10:30 am.");
    expect(text).toMatch(/Voucher bonus 2,000 of 3,000 .*All SmartBuy bonus 2,000 of 15,000 .*All iShop bonus 0 of 18,000/);
  });
  it("says no at the limit, and never offers a rupee amount that earns nothing", () => {
    const text = show(payload([charge("a", "2026-12-05", 3_000)]));
    expect(text).toContain("No, limit reached");
    expect(text).toContain("₹0 Vouchers earn only ordinary points until 1 Jan.");
  });
  it("says wait when only today's limit is used up", () => {
    const text = show(payload([], [charge("a", "2026-12-27", 10_000, { times: 6 })]));
    expect(text).toContain("Not today");
    expect(text).toContain("Today’s limit is used up, so wait until tomorrow.");
  });
  it("compares cards for the amount in the box and names the better one", () => {
    const text = show(payload([charge("a", "2026-12-05", 2_900)])); // room for ₹750; the box starts at 10,000
    expect(text).toMatch(/EPM Most points 1,800 points All of it earns 6X\./);
    expect(text).toMatch(/Infinia 430 points ₹750 earns 5X\. The other ₹9,250 earns ordinary points\./);
  });
  it("explains cards that earn nothing on vouchers", () => {
    expect(show(payload([]))).toContain("Magnus: gift cards have earned no points since 28 August 2026.");
  });
  it("reports a failure in one line, with no numbers", () => {
    const text = show({ error: "Couldn’t load your voucher purchases. Please retry." });
    expect(text).toBe("Can I buy more? Couldn’t load your voucher purchases. Please retry. Retry");
  });
  it("shows no made-up room while loading, and nothing for a wallet without such cards", () => {
    expect(show(null)).toBe("Can I buy more? Working out your limits…");
    expect(show({ cards: [], others: [], last_sync: null })).toBe("");
  });
});

describe("the line on Home", () => {
  it("matches the Vouchers screen", () => {
    expect(show(payload([charge("a", "2026-12-05", 2_000)]), VoucherRoomLine)).toBe("Vouchers you can still buy at full points Infinia ₹7,500 EPM ₹1,20,000 →");
  });
  it("stays silent without an answer", () => {
    expect(show(null, VoucherRoomLine)).toBe("");
    expect(show({ error: "x" }, VoucherRoomLine)).toBe("");
  });
});
