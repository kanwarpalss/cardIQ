import { describe, expect, it } from "vitest";
import { istDay } from "@/lib/rewards/dates";
import { parseSavedVoucher, recordedVoucherUse, voucherWalletItems, walletItemIsUsed, walletItemNeedsReview, type PurchasedVoucher } from "./voucher-wallet";

const draw = (amount: number, evidence?: string) => ({ amount, evidence });
const purchase: PurchasedVoucher = {
  id: "1", brand: "Shop", brand_key: "shop", code: null, face_value: 100,
  purchased_at: "2026-11-01T00:00:00Z", valid_till: "2026-12-25", funding_source: "card",
  drawn: 0, remaining: 100, spends: [], funding_txn: null,
};

describe("voucher review", () => {
  it.each([
    [[draw(100, "manual")], "used"],
    [[draw(99.99, "email")], "some-use"],
    [[draw(100, "email"), draw(-0.01)], "some-use"],
    [[draw(99.99, "email"), draw(0.01, "inferred_fifo")], "likely-used"],
    [[draw(100, "inferred_split")], "likely-used"],
    [[draw(100)], "likely-used"],
    [[draw(100, "inferred_fifo"), draw(-0.01, "email")], "likely-some-use"],
    [[draw(40, "inferred_fifo"), draw(-40)], "unknown"],
    [[draw(NaN, "email")], "unknown"],
    [[], "unknown"],
  ] as const)("classifies draw set %j as %s", (draws, label) => {
    expect(recordedVoucherUse(100, [...draws])).toBe(label);
  });

  it("keeps expiry, a star, user decisions, and evidence independent", () => {
    const spends = [{ ...draw(100, "inferred_fifo"), orderId: "o", merchant: "Shop", orderAt: "2026-11-02" }];
    const active = voucherWalletItems([{ ...purchase, spends, wallet_starred: true }], [],
      istDay(new Date("2026-12-25T18:29:59.999Z")))[0];
    expect(active).toMatchObject({ expired: false, starred: true, marked: null, recorded: "likely-used" });
    expect(walletItemNeedsReview(active)).toBe(true);
    expect(walletItemIsUsed(active)).toBe(false);
    const expired = voucherWalletItems([{ ...purchase, spends, wallet_starred: true, wallet_status: "unused" }], [],
      istDay(new Date("2026-12-25T18:30:00.000Z")))[0];
    expect(expired).toMatchObject({ expired: true, starred: true, marked: "unused", recorded: "likely-used" });
    expect(walletItemNeedsReview(expired)).toBe(false);
  });
});

describe("saved voucher input", () => {
  it("accepts an unknown value or expiry and keeps a literal zero distinct", () => {
    expect(parseSavedVoucher({ brand: "Café Ω 🏨", notes: "Could not redeem", expires_on: "", value_inr: "" }))
      .toMatchObject({ brand: "Café Ω 🏨", notes: "Could not redeem", expires_on: null, value_inr: null, quantity: 1 });
    expect(parseSavedVoucher({ brand: "Shop", value_inr: "0" })?.value_inr).toBe(0);
    expect(parseSavedVoucher({ brand: "Shop", value_inr: "₹1,50,000.05" })?.value_inr).toBe(150000.05);
  });
  it.each([
    { brand: " " }, { value_inr: "₹" }, { value_inr: "0x10" }, { value_inr: "1e3" },
    { value_inr: "100.001" }, { value_inr: "10000000000" }, { value_inr: -1 },
    { expires_on: "2027-02-29" }, { expires_on: "0000-12-25" },
    { quantity: 0 }, { quantity: "2" }, { quantity: 1.5 }, { quantity: 2147483648 },
    { voucher_type: "constructor" }, { notes: "x".repeat(501) },
  ])("rejects malformed or oversized voucher fields %j", fields => {
    expect(parseSavedVoucher({ brand: "Shop", ...fields })).toBeNull();
  });
});
