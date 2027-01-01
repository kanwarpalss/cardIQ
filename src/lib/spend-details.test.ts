import { describe, expect, it } from "vitest";
import { confirmedPurchasesByTxn, groupVoucherSpendDetails, hasExpandableSpendDetails, shouldShowOrderTotal } from "./spend-details";

describe("spend detail expansion", () => {
  it("makes only uniquely confirmed purchase items searchable or expandable", () => {
    const purchase = { id: "p", txn_id: "purchase", kind: "order", review_status: "confirmed", items: [{ name: "Shirt" }] };
    const rows = [purchase,
      { ...purchase, id: "refund", txn_id: "credit", kind: "refund" },
      { ...purchase, id: "pending", txn_id: "proposal", review_status: "pending" },
      { ...purchase, id: "legacy", txn_id: "legacy", review_status: null },
      { ...purchase, id: "copy1", txn_id: "shared" },
      { ...purchase, id: "copy2", txn_id: "shared" },
    ];
    expect([...confirmedPurchasesByTxn(rows)]).toEqual([["purchase", purchase]]);
    expect([...confirmedPurchasesByTxn(rows.toReversed())]).toEqual([["purchase", purchase]]);
  });
  it("offers the same expansion affordance for order items or vouchers", () => {
    expect(hasExpandableSpendDetails({ source: "generic", items: [{ name: "Shirt" }] }, [])).toBe(true);
    expect(hasExpandableSpendDetails(undefined, groupVoucherSpendDetails([{ brand: "Luxe", face_value: 5_000 }]))).toBe(true);
    expect(hasExpandableSpendDetails({ source: "generic", items: [] }, [])).toBe(false);
    expect(hasExpandableSpendDetails({ source: "razorpay", items: [], merchant_name: "Oak Tray", order_ref: null }, [])).toBe(true);
    expect(hasExpandableSpendDetails({ source: "district", items: [] }, [])).toBe(true);
  });

  it("shows the order total only when the charge and the prices don't already say it", () => {
    const show = (total: number | string | null, charged: number, ...items: { qty?: number; price?: number }[]) => shouldShowOrderTotal({ total_amount: total, items }, charged);
    expect(show(1200, 1200, { price: 1200 })).toBe(false);
    expect(show("1200", 1200.25, { qty: 2, price: 600 })).toBe(false);      // price each
    expect(show(1200, 1200, { qty: 2, price: 1200 })).toBe(false);          // price for the line
    expect(show(1100, 1100, { price: 1200 })).toBe(true);                   // discounted
    expect(show(1200, 700, { price: 1200 })).toBe(true);                    // part paid by voucher
    expect(show(1200, 1200)).toBe(false);
    expect(show(1200, 1200, {})).toBe(false);
    expect(show(null, 1200, { price: 1200 })).toBe(false);
  });

  it("groups repeated vouchers without losing their value", () => {
    expect(groupVoucherSpendDetails([
      { brand: "Luxe", face_value: 5_000 },
      { brand: "luxe", face_value: 5_000 },
      { brand: "Luxe", face_value: 2_000 },
    ])).toEqual([
      { brand: "Luxe", faceValue: 5_000, quantity: 2, total: 10_000 },
      { brand: "Luxe", faceValue: 2_000, quantity: 1, total: 2_000 },
    ]);
  });

  it("does not create an expansion for malformed voucher details", () => {
    const groups = groupVoucherSpendDetails([
      { brand: "   ", face_value: 5_000 },
      { brand: "Luxe", face_value: 0 },
      { brand: "Luxe", face_value: Number.NaN },
    ]);
    expect(groups).toEqual([]);
    expect(hasExpandableSpendDetails(undefined, groups)).toBe(false);
  });
});
