import { describe, expect, it } from "vitest";
import { VOUCHER_LIMITS, NO_VOUCHER_BONUS } from "./rules";
import {
  addMonths, buildLimitCharges, chargeDescriptor, estimatePurchase, limitMonths,
  monthUsage, noBonusBrands, pairBookings, parseIshopBooking, periodFor, portalActivity, purchaseRoom, voucherRoom,
  type IssuedVoucher, type PortalBooking, type PortalTxn,
} from "./limits";
import { CARD_REGISTRY } from "../cards/registry";
import { validDay } from "../rewards/dates";

// Made-up purchases only: this repo is public.
const infinia = VOUCHER_LIMITS.hdfc_infinia;
const epm = VOUCHER_LIMITS.icici_emeralde_private_metal;
let n = 0;
const txn = (day: string, amount: number, descriptor = "gyftr via smartbuy", p: Partial<PortalTxn> = {}): PortalTxn => ({
  id: `t${String(++n).padStart(3, "0")}`, amount_inr: amount, txn_at: `${day}T12:00:00+05:30`, txn_type: "debit", descriptor, day_only: false, ...p,
});
const use = (spec: typeof infinia, txns: PortalTxn[], month: string, bookings: PortalBooking[] = [], vouchers: IssuedVoucher[] = []) =>
  monthUsage(spec, buildLimitCharges(spec, txns, bookings, vouchers).charges, month)!;

describe("points per purchase", () => {
  it.each([
    [0, 0, 0], [-500, 0, 0], [NaN, 0, 0], [149.99, 0, 0], [150, 5, 20], [299.99, 5, 20], [300, 10, 40], [22_500, 750, 3_000],
  ])("Infinia vouchers for ₹%s earn %s ordinary and %s bonus", (rupees, base, bonus) => {
    const e = estimatePurchase(infinia, use(infinia, [], "2026-12"), rupees, "2026-12-10");
    expect([e.base, e.bonus, e.total]).toEqual([base, bonus, base + bonus]);
  });
  it.each([[199.99, 0, 0], [200, 6, 30], [399, 6, 30], [20_000, 600, 3_000]])("Emeralde vouchers for ₹%s earn %s and %s", (rupees, base, bonus) => {
    const e = estimatePurchase(epm, use(epm, [], "2026-12"), rupees, "2026-12-10");
    expect([e.base, e.bonus]).toEqual([base, bonus]);
  });
  it.each([
    ["yatra flight via smart", 20], ["myntra via smartbuy", 20], ["pharmeasy via smartbuy", 45], ["igp com via smartbuy", 45],
    ["hotel via smartbuy", 45], ["irctc via smartbuy", 10], ["something new via smartbuy", 20], ["gyftr com via smartbuy", 0],
    ["gyftr via smartbuy", 20], ["gyftr smartbuy one", 20], ["woohoo", 20],
  ])("%s earns %s bonus per ₹150", (descriptor, bonus) => {
    expect(use(infinia, [txn("2026-12-02", 150, descriptor)], "2026-12").total.used).toBe(bonus);
  });
});

describe("monthly limits", () => {
  it("keeps non-travel portal bonuses in the shared cap and applies a refund to the original flight", () => {
    const rows = [
      txn("2026-12-02", 15_000), txn("2026-12-03", 7_550, "flight via smartbuy"),
      txn("2026-12-04", 450, "hotel via smartbuy"), txn("2026-12-05", 1_500, "pharmeasy via smartbuy"),
      txn("2027-01-02", 150, "flight via smartbuy", { txn_type: "credit" }),
    ];
    const december = use(infinia, rows, "2026-12");
    expect(december.total.used).toBe(3_565);
    expect(portalActivity(december).map(row => [row.kind, row.spent, row.bonus])).toEqual([
      ["voucher", 15_000, 2_000], ["flight", 7_400, 980], ["hotel", 450, 135],
    ]);
    expect(use(infinia, rows, "2027-01").total.used).toBe(0);
    expect(purchaseRoom(infinia, december, "2026-12-10", "flight").rupees).toBe(85_650);
  });
  it("vouchers stop at 3,000 while a flight still uses the wider 15,000", () => {
    const u = use(infinia, [txn("2026-12-02", 30_000), txn("2026-12-03", 15_000, "yatra flight via smart")], "2026-12");
    expect(u.voucher).toEqual({ used: 3_000, cap: 3_000 });
    expect(u.total).toEqual({ used: 5_000, cap: 15_000 });
    expect(u.lost).toBe(1_000);
    expect(voucherRoom(infinia, u, "2026-12-10")).toEqual({ points: 0, rupees: 0, todayRupees: 0 });
  });
  it("a big flight can close voucher room even though the voucher limit is untouched", () => {
    const u = use(infinia, [txn("2026-12-02", 111_000, "yatra flight via smart")], "2026-12");
    expect(u.voucher!.used).toBe(0);
    expect(voucherRoom(infinia, u, "2026-12-10")).toEqual({ points: 200, rupees: 1_500, todayRupees: 1_500 });
  });
  it("the exact limit is fully earned; one more step earns nothing extra", () => {
    const exact = use(infinia, [txn("2026-12-02", 22_500)], "2026-12");
    expect([exact.voucher!.used, exact.lost]).toEqual([3_000, 0]);
    const over = use(infinia, [txn("2026-12-02", 22_650)], "2026-12");
    expect([over.voucher!.used, over.lost]).toEqual([3_000, 20]);
  });
  it("rounds room down to whole steps, so the rupees shown always earn in full", () => {
    // 45 a step from PharmEasy leaves room that isn't a multiple of 20.
    const u = use(infinia, [txn("2026-12-02", 150 * 333, "pharmeasy via smartbuy")], "2026-12");
    expect(u.total.used).toBe(14_985);
    expect(voucherRoom(infinia, u, "2026-12-10")).toEqual({ points: 15, rupees: 0, todayRupees: 0 });
  });
  it("before July 2026 vouchers shared only the 15,000", () => {
    expect(periodFor(infinia, "2026-06")!.voucherCap).toBeUndefined();
    expect(periodFor(infinia, "2026-07")!.voucherCap).toBe(3_000);
    const june = use(infinia, [txn("2026-06-10", 30_000)], "2026-06");
    expect([june.voucher, june.total.used]).toEqual([null, 4_000]);
  });
  it("has no answer for a month before the known rules", () => {
    expect(monthUsage(infinia, [], "2025-09")).toBeNull();
  });
  it("splits months at midnight in India, not in London", () => {
    const late = txn("", 1_500, undefined, { txn_at: "2026-11-30T18:29:59Z" }); // 23:59:59 IST on the 30th
    const early = txn("", 3_000, undefined, { txn_at: "2026-11-30T18:30:00Z" }); // 00:00 IST on the 1st
    expect(use(infinia, [late, early], "2026-11").total.used).toBe(200);
    expect(use(infinia, [late, early], "2026-12").total.used).toBe(400);
  });
});

describe("Emeralde's one-day limit", () => {
  it("uses the same daily and monthly limits across hotels, flights and vouchers", () => {
    const hotel = txn("2026-12-10", 30_200, "iShop hotel");
    const flight = txn("2026-12-10", 400, "iShop flight");
    const before = use(epm, [hotel], "2026-12");
    expect(estimatePurchase(epm, before, 400, hotel.txn_at.slice(0, 10), "flight")).toMatchObject({
      base: 12, bonus: 34, spend: { fullRate: 200, partialRate: 200 },
    });
    const after = use(epm, [hotel, flight], "2026-12");
    expect(["voucher", "flight", "hotel"].map((kind) =>
      purchaseRoom(epm, after, "2026-12-10", kind as "voucher" | "flight" | "hotel").todayRupees)).toEqual([0, 0, 0]);
    expect(purchaseRoom(epm, after, "2026-12-11", "hotel")).toEqual({ points: 8_000, rupees: 24_200, todayRupees: 24_200 });
    expect(purchaseRoom(epm, after, "2026-12-11", "voucher").rupees).toBe(53_200);
  });
  it("stops the day at 10,000 but leaves the rest of the month for tomorrow", () => {
    const u = use(epm, [txn("2026-12-10", 80_000, "reward360 global servi")], "2026-12");
    expect([u.total.used, u.lost]).toEqual([10_000, 2_000]);
    expect(voucherRoom(epm, u, "2026-12-10")).toEqual({ points: 8_000, rupees: 53_200, todayRupees: 0 });
    expect(voucherRoom(epm, u, "2026-12-11").todayRupees).toBe(53_200);
  });
  it("shows an untouched month as ₹1.2L, at most ₹66,600 in one day", () => {
    expect(voucherRoom(epm, use(epm, [], "2026-12"), "2026-12-10")).toEqual({ points: 18_000, rupees: 120_000, todayRupees: 66_600 });
  });
  it("two half-limit days fill separately", () => {
    const u = use(epm, [txn("2026-12-10", 40_000, "ishop"), txn("2026-12-11", 40_000, "ishop")], "2026-12");
    expect([u.total.used, u.byDay["2026-12-10"]]).toEqual([12_000, 6_000]);
  });
});

describe("the amount box", () => {
  const u = use(infinia, [txn("2026-12-02", 15_000)], "2026-12"); // 1,000 of 3,000 left
  it("pays the bonus only up to the limit and says how much spills over", () => {
    expect(estimatePurchase(infinia, u, 20_000, "2026-12-10")).toEqual({
      base: 665, bonus: 1_000, total: 1_665,
      spend: { fullRate: 7_500, partialRate: 0, baseRate: 12_450, noPoints: 50 },
    });
  });
  it.each([
    [66_799.99, 1_998, 9_990, 66_600, 0, 0, 199.99],
    [66_800, 2_004, 10_000, 66_600, 200, 0, 0],
    [67_000.01, 2_010, 10_000, 66_600, 200, 200, 0.01],
  ])("accounts for every paise at the daily-cap boundary, ₹%s", (amount, base, bonus, fullRate, partialRate, baseRate, noPoints) => {
    const result = estimatePurchase(epm, use(epm, [], "2026-12"), amount, "2026-12-10");
    expect(result).toEqual({ base, bonus, total: base + bonus, spend: { fullRate, partialRate, baseRate, noPoints } });
    expect(Object.values(result.spend).reduce((sum, value) => sum + Math.round(value * 100), 0)).toBe(Math.round(amount * 100));
  });
  it("can still earn a partial bonus with zero room at the full rate", () => {
    const partial = use(infinia, [txn("2026-12-02", 150 * 333, "pharmeasy via smartbuy")], "2026-12");
    expect(voucherRoom(infinia, partial, "2026-12-10").todayRupees).toBe(0);
    expect(estimatePurchase(infinia, partial, 150, "2026-12-10")).toEqual({
      base: 5, bonus: 15, total: 20, spend: { fullRate: 0, partialRate: 150, baseRate: 0, noPoints: 0 },
    });
  });
});

describe("refunds", () => {
  const refund = (day: string, amount: number, descriptor: string) => txn(day, amount, descriptor, { txn_type: "credit", day_only: true });
  it("frees the room its purchase used, even when the statement line lands earlier the same day", () => {
    const buy = txn("2026-12-08", 3_000, "myntra via smartbuy", { txn_at: "2026-12-08T19:37:00+05:30" });
    expect(use(infinia, [buy, refund("2026-12-08", 3_000, "myntra via smartbuygurgaon")], "2026-12").total.used).toBe(0);
  });
  it("adds several part refunds against one order", () => {
    const u = use(infinia, [txn("2026-12-01", 9_000, "myntra via smartbuy"), refund("2026-12-05", 1_500, "myntra via smartbuy"), refund("2026-12-09", 3_000, "myntra via smartbuy")], "2026-12");
    expect(u.charges[0]).toMatchObject({ refunded: 4_500, bonus: 600 });
  });
  it("a later month's refund lowers the month of the purchase, never this month's count", () => {
    const rows = [txn("2026-11-28", 4_500), txn("2026-12-02", 1_500), refund("2026-12-05", 4_500, "gyftr via smartbuy")];
    expect(use(infinia, rows, "2026-11").voucher!.used).toBe(0);
    expect(use(infinia, rows, "2026-12").voucher!.used).toBe(200);
  });
  it("never invents room: a refund with no purchase, or bigger than it, is reported instead", () => {
    const { charges, looseRefunds } = buildLimitCharges(infinia, [txn("2026-12-02", 1_500, "myntra via smartbuy"), refund("2026-12-05", 1_650, "myntra via smartbuy"), refund("2026-12-06", 300, "igp com via smartbuy")]);
    expect(charges[0].refunded).toBe(0);
    expect(looseRefunds.map(r => [r.label, r.amount])).toEqual([["Myntra", 1_650], ["IGP", 300]]);
  });
  it("does not reach back to a purchase made after the refund", () => {
    expect(buildLimitCharges(infinia, [refund("2026-12-01", 1_500, "myntra via smartbuy"), txn("2026-12-02", 1_500, "myntra via smartbuy")]).looseRefunds).toHaveLength(1);
  });
});

describe("what a charge was for", () => {
  it.each([
    ["Rs.1,500.00 is debited from your HDFC Bank Credit Card ending 0000 towards MYNTRA VIA SMARTBUY on 08 Dec, 2026", "Myntra", "myntra via smartbuy"],
    ["Dear Customer, your card XX0000 has been used for a transaction of INR 2,000.00 on Dec 19, 2026 at 09:38:43. Info: REWARD360 GLOBAL SERVI. The Available", "iShop", "ishop"],
    ["2026-12-08 | MYNTRA VIA SMARTBUYGURGAON | 1500.00 Cr — line from the statement", "Myntra", "myntra via smartbuygurgaon"],
  ])("reads the bank's own payee text", (body, merchant, expected) => {
    expect(chargeDescriptor(infinia, body, merchant)).toBe(expected === "ishop" ? null : expected);
  });
  it("ignores a portal advert in the footer of an unrelated charge", () => {
    const body = "Rs.900.00 is debited from your HDFC Bank Credit Card ending 0000 towards CORNER CAFE on 08 Dec, 2026. Shop on SmartBuy and earn 10X. GyFTR vouchers available.";
    expect(chargeDescriptor(infinia, body, "Corner Cafe")).toBeNull();
  });
  it("falls back to the saved name when there is no email text", () => {
    expect(chargeDescriptor(infinia, null, "Gyftr")).toBe("gyftr");
    expect(chargeDescriptor(infinia, null, null)).toBeNull();
  });
  it("does not mistake another shop for iShop", () => {
    expect(chargeDescriptor(epm, "used. Info: MAI SHOPPE. The Available", "Multi Shop")).toBeNull();
    expect(chargeDescriptor(epm, "used. Info: I SHOP. The Available", "I Shop")).toBe("i shop");
  });
});

const mail = (p: Partial<Parameters<typeof parseIshopBooking>[0]> = {}) => ({
  id: "m1", from: "donotreply@ishoprewards.com", subject: "Your Shopping Voucher Booking with iShop is Successful - Order Reference Number ISIMADEUP1",
  body: "Order Date\n 19 December 2026 09:38:02 Amount Paid &#8377; 10,000.00 Paid by Cash", ...p,
});
describe("iShop confirmations", () => {
  it("reads what was bought, when in India and for how much", () => {
    expect(parseIshopBooking(mail())).toEqual({ id: "m1", ref: "ISIMADEUP1", what: "shopping voucher booking", ordered_at: "2026-12-19T04:08:02.000Z", amount: 10_000 });
    expect(parseIshopBooking(mail({ from: "iShop <donotreply@ishoprewards.com>", body: "Order Date 03 October 2026 20:34:45 Amount Paid ₹5,206.50" }))!.amount).toBe(5_206.5);
  });
  it.each([
    [{ from: "\"ishoprewards support\" <support@ishoprewards.com>" }], [{ from: "donotreply@ishoprewards.com.evil.test" }],
    [{ subject: "Re: Your Shopping Voucher Booking with iShop is Successful" }], [{ body: "Order Date 19 Smarch 2026 09:38:02" }], [{ body: "" }],
  ])("refuses a reply, a lookalike or an unreadable date: %j", p => { expect(parseIshopBooking(mail(p))).toBeNull(); });

  const booking = (id: string, at: string, amount: number | null, p: Partial<PortalBooking> = {}): PortalBooking =>
    ({ id, ref: id, what: "shopping voucher booking", ordered_at: at, amount, ...p });
  const at = (time: string, amount: number, p: Partial<PortalTxn> = {}) => txn("2026-12-10", amount, "reward360", { txn_at: `2026-12-10T${time}+05:30`, ...p });
  it("matches two orders minutes apart by amount, each used once", () => {
    const [a, b] = [at("18:44:00", 3_000), at("18:59:00", 2_000)];
    const pairs = pairBookings([a, b], [booking("two", "2026-12-10T13:28:00Z", 2_000), booking("three", "2026-12-10T13:13:00Z", 3_000)]);
    expect([pairs.get(a.id)!.id, pairs.get(b.id)!.id]).toEqual(["three", "two"]);
  });
  it("still finds a flight part-paid in points, but not an order from another day", () => {
    const flight = at("20:38:00", 6_400);
    expect(pairBookings([flight], [booking("f", "2026-12-10T15:04:00Z", 7_500)]).get(flight.id)!.id).toBe("f");
    expect(pairBookings([flight], [booking("f", "2026-12-09T15:04:00Z", 6_400)]).size).toBe(0);
  });
  it("a statement line has no time, so it needs the same day and amount", () => {
    const line = at("12:00:00", 6_000, { day_only: true });
    expect(pairBookings([line], [booking("b", "2026-12-10T03:48:00Z", 6_000)]).size).toBe(1);
    expect(pairBookings([line], [booking("b", "2026-12-10T03:48:00Z", 5_000)]).size).toBe(0);
  });
  it("a hotel earns 12X, and a brand ICICI excluded earns no bonus from February", () => {
    const v = (brand: string, face: number, code: string): IssuedVoucher => ({ txn_id: null, gmail_message_id: "b", brand, face_value: face, code });
    const one = [at("09:00:00", 2_000)], when = "2026-12-10T03:29:00Z";
    expect(use(epm, one, "2026-12", [booking("b", when, 2_000, { what: "hotel booking" })]).total.used).toBe(660);
    const mixed = use(epm, one, "2026-12", [booking("b", when, 2_000)], [v("Swiggy Money", 1_000, "AAA111"), v("Uber", 1_000, "BBB222")]);
    expect(mixed.charges[0]).toMatchObject({ bonus: 150, base: 60, detail: "Swiggy Money, Uber", note: "No bonus on Swiggy Money" });
    const january = [txn("2026-01-10", 2_000, "i shop", { txn_at: "2026-01-10T09:00:00+05:30" })];
    expect(use(epm, january, "2026-01", [booking("b", "2026-01-10T03:29:00Z", 2_000)], [v("Swiggy Money", 2_000, "AAA111")]).total.used).toBe(300);
  });
  describe("brands that stopped earning on iShop", () => {
    const bonusOn = (brand: string, txn_at: string) => {
      const id = `t${++n}`;
      const bought: IssuedVoucher = { txn_id: id, gmail_message_id: "b", brand, face_value: 2_000, code: "AAA111" };
      const charge = txn("2026-12-10", 2_000, "i shop", { id, txn_at });
      return buildLimitCharges(epm, [charge], [], [bought]).charges[0];
    };
    it.each([
      "Zomato", "Zomato Gift Card", "Apple", "Apple Premium Reseller", "Bhima Jewellers - Gold Jewellery", "Caratlane Diamond Jewellery", "Caratlane Jewellery",
      "Shaya by CaratLane Silver Jewellery", "Euphoria Gold Coin", "Giva Gold Jewellery", "Giva Silver Jewellery", "GRT Jewellers",
      "Jos Alukkas Gold Jewellery", "Joyalukkas Diamond & Platinum", "Joyalukkas Gold Jewellery", "Mia E-Gift Card",
    ])("%s counts no bonus from 2 January 2027 in India, and its usual bonus before", brand => {
      expect(bonusOn(brand, "2027-01-01T23:59:59+05:30")).toMatchObject({ bonus: 300, note: null });
      expect(bonusOn(brand, "2027-01-02T00:00:00+05:30")).toMatchObject({ bonus: 0, base: 60, note: expect.stringMatching(/^No bonus on /) });
    });
    it.each(["Amazon Pay", "Swiggy Money", "Kalyan Jewellers Gold Jewellery", "Tanishq Studded", "Mia By Tanishq", "Reliance Jewels"])("%s stays without a bonus from February 2026 on", brand => {
      expect(["2026-01-31", "2026-02-01", "2027-01-01", "2027-01-02", "2027-06-01"].map(day => bonusOn(brand, `${day}T12:00:00+05:30`).bonus)).toEqual([300, 0, 0, 0, 0]);
    });
    it.each(["Amazon Shopping", "Amazon Fresh", "Starbucks", "Campus", "Estele", "Titan", "Taneira", "Pineapple House", "Miami Grill", "Applebee's"])("%s keeps its bonus", brand => {
      expect(bonusOn(brand, "2027-01-02T12:00:00+05:30")).toMatchObject({ bonus: 300, note: null });
    });
  });
  it("an iShop order never relabels a SmartBuy purchase made the same minute", () => {
    const pill = txn("2026-12-10", 6_000, "pharmeasy via smartbuy", { txn_at: "2026-12-10T10:20:00+05:30" });
    const vouchers: IssuedVoucher[] = [{ txn_id: null, gmail_message_id: "b", brand: "Uber", face_value: 6_000, code: "AAA111" }];
    expect(use(infinia, [pill], "2026-12", [booking("b", "2026-12-10T04:49:00Z", 6_000)], vouchers).charges[0])
      .toMatchObject({ label: "PharmEasy", detail: null, times: 10, bonus: 1_800 });
  });
  it("a resent confirmation is one order, and its vouchers count once", () => {
    const one = at("09:00:00", 1_000);
    const twice = ["first", "again"].map(id => booking(id, "2026-12-10T03:29:00Z", 1_000, { ref: "SAME" }));
    const vouchers = ["first", "again"].map(id => ({ txn_id: null, gmail_message_id: id, brand: "Swiggy Money", face_value: 1_000, code: "AAA111" }));
    expect(use(epm, [one], "2026-12", twice, vouchers).charges[0]).toMatchObject({ detail: "Swiggy Money", bonus: 0 });
  });
  it("deduplicates case variants without merging two different brands with the same raw code", () => {
    const payment = at("09:00:00", 3_000);
    const detail = booking("b", "2026-12-10T03:29:00Z", 3_000);
    const issued = (brand: string, code: string): IssuedVoucher => ({
      brand, code, face_value: 1_500, txn_id: null, gmail_message_id: "b",
    });
    const usage = use(epm, [payment], "2026-12", [detail], [
      issued("Uber", "EXAMPLE42"), issued("Uber", " example42 "), issued("Swiggy Money", "EXAMPLE42"),
    ]);
    expect(usage.charges[0]).toMatchObject({ voucherCount: 2, detail: "Uber, Swiggy Money", bonus: 210 });
  });
});

describe("calendar", () => {
  it("moves across year boundaries", () => {
    expect([addMonths("2026-01", -1), addMonths("2026-12", 1)]).toEqual(["2025-12", "2027-01"]);
  });
  it("offers at most a year, and nothing before the first known rules", () => {
    const months = limitMonths(Object.values(VOUCHER_LIMITS), "2026-12-10");
    expect([months[0], months.at(-1), months.length]).toEqual(["2026-12", "2026-01", 12]);
    expect(limitMonths([infinia], "2025-11-05")).toEqual(["2025-11", "2025-10"]);
    expect(limitMonths([], "2026-12-10")).toEqual([]);
  });
});

describe("the rules themselves", () => {
  it("cover every card cardIQ supports, once", () => {
    for (const key of [...Object.keys(VOUCHER_LIMITS), ...Object.keys(NO_VOUCHER_BONUS)]) expect(CARD_REGISTRY[key]).toBeTruthy();
    for (const key of Object.keys(VOUCHER_LIMITS)) expect(NO_VOUCHER_BONUS[key]).toBeUndefined();
  });
  it.each(Object.values(VOUCHER_LIMITS))("$product_key has dated sources, ordered periods and a rule for anything", spec => {
    expect(validDay(spec.checked_on)).toBe(true);
    expect(spec.sources.length).toBeGreaterThan(1);
    expect(spec.periods.map(p => p.from)).toEqual(spec.periods.map(p => p.from).sort());
    expect(spec.earns.some(r => r.match.test("never seen before"))).toBe(true);
    expect(spec.earns.find(r => r.kind === "voucher" && r.times > 1)!.times).toBe(spec.voucherTimes);
  });
  it("names every no-bonus brand it acts on, and shows the newest list", () => {
    const lists = epm.noBonusBrands!;
    expect(lists.map(list => list.from)).toEqual(["2026-02-01", "2027-01-02"]);
    for (const list of lists) {
      for (const name of list.names.split(/, | and /)) {
        expect(name).toMatch(list.match);
        expect(epm.rules.filter(rule => /none on|No bonus since/.test(rule)).join(" ")).toContain(name);
      }
    }
    expect(epm.except).toBe(lists.at(-1)!.names);
    expect(noBonusBrands(epm, "2026-01-31")).toBeUndefined();
    expect(noBonusBrands(infinia, "2027-01-02")).toBeUndefined();
  });
});
