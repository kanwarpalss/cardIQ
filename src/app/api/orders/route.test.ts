import { beforeEach, expect, it, vi } from "vitest";
import { GET } from "./route";

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  orders: [] as Row[],
  gmail_seen_messages: [] as Row[],
  transactions: [] as Row[],
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "test-user" } } }) },
    from(table: keyof typeof db) {
      const filters: ((row: Row) => boolean)[] = [];
      let from = 0;
      let to = Infinity;
      const query = {
        select: () => query,
        eq: (key: string, value: unknown) => { filters.push(row => row[key] === value); return query; },
        in: (key: string, values: unknown[]) => { filters.push(row => values.includes(row[key])); return query; },
        order: () => query,
        range: (start: number, end: number) => { from = start; to = end; return query; },
        then(resolve: (value: { data: Row[]; error: null; count: number }) => unknown) {
          const rows = db[table].filter(row => filters.every(filter => filter(row)));
          return Promise.resolve({ data: structuredClone(rows.slice(from, to + 1)), error: null, count: rows.length }).then(resolve);
        },
      };
      return query;
    },
  }),
}));

beforeEach(() => {
  const rejected = { user_id: "test-user", source: "generic", kind: "order", order_at: "2026-11-01T12:00:00Z",
    raw_subject: "Your order was delivered", total_amount: 125, txn_id: null, review_status: "rejected", items: [] };
  db.orders = ["courier", "real-receipt", "missing-header", "manual"].map(id => ({
    ...rejected, id, gmail_message_id: id, payment_evidence: id === "manual" ? "manual" : null,
  }));
  db.gmail_seen_messages = [
    { user_id: "test-user", gmail_message_id: "courier", raw_from: "Tracking <track@delhivery.com>" },
    { user_id: "test-user", gmail_message_id: "real-receipt", raw_from: "orders@juniper.example" },
    { user_id: "other-user", gmail_message_id: "missing-header", raw_from: "track@delhivery.com" },
    { user_id: "test-user", gmail_message_id: "manual", raw_from: "track@delhivery.com" },
  ];
  db.transactions = [];
});

it("omits a retired courier email from Orders while keeping real and manually reviewed purchases", async () => {
  const response = await GET();
  expect(response.status).toBe(200);
  const { orders } = await response.json();
  expect(orders.map((order: Row) => order.id)).toEqual(["real-receipt", "missing-header", "manual"]);
  expect(orders.every((order: Row) => !("raw_from" in order))).toBe(true);
});

it("returns named dining receipts and purchases with useful details", async () => {
  const row = (id: string, source: string, merchant_name: string | null, raw_subject: string, extra = {}) => ({
    id, source, merchant_name, raw_subject, gmail_message_id: id, user_id: "test-user", kind: "order",
    order_at: "2026-11-01T12:00:00Z", total_amount: 410, txn_id: null, review_status: "rejected", items: [],
    ...extra,
  });
  db.orders = [
    row("district", "district", "The District Grill", "Your bill payment at The District Grill"),
    row("eazy-missing", "eazydiner", "PayEazy", "₹410 paid to ---- via PayEazy"),
    row("legacy-eazy", "generic", "EazyDiner", "Order 900000012345"),
    row("legacy-rail", "razorpay", "EazyDiner Private Limited", "Payment successful for EazyDiner"),
    row("legacy-dineout", "generic", null, "Swiggy Dineout Payment received for order ID: DEMO"),
    row("dineout-missing", "swiggy", "Swiggy Dineout", "Swiggy Dineout Payment received for order ID: DEMO",
      { items: [{ name: "Restaurant bill at Swiggy Dineout" }] }),
    row("delivery", "swiggy", null, "Your Swiggy Gourmet order was delivered before time", { items: [{ name: "Banana fritters" }] }),
    row("unrelated", "generic", "The District Grill", "Your order #DEMO was confirmed"),
    row("rail", "generic", "PayU Payments", "Payment confirmation"),
    row("refund", "razorpay", "Razorpay", "Refund processed", { kind: "refund", order_ref: "RF-DEMO" }),
    row("renewal-notice", "apple", "Apple", "Your Subscription Renewal"),
    row("billing-problem", "apple", "Apple", "Billing Problem"),
    row("expiring", "apple", "Apple", "Your Subscription is Expiring"),
    row("apple-receipt", "apple", "Apple", "Your receipt from Apple.", { order_ref: "APPLE-DEMO" }),
  ];
  const response = await GET();
  expect(response.status).toBe(200);
  const { orders } = await response.json();
  expect(orders.map((order: Row) => order.id)).toEqual(["district", "delivery", "unrelated", "refund", "apple-receipt"]);
  expect(orders.every((order: Row) => order.total_amount === 410)).toBe(true);
});
