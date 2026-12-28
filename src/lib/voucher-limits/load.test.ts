import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadVoucherLimits } from "./load";
import { monthUsage } from "./limits";
import { VOUCHER_LIMITS } from "./rules";

// Made-up endings: the real chains are locked in private-details.ts.
vi.mock("../private-details", () => ({ reissuedCards: () => [["7705", "0724"], ["0245", "7619"]] }));
const mocks = vi.hoisted(() => ({ user: null as { id: string } | null, client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  ...(mocks.client as object), auth: { getUser: async () => ({ data: { user: mocks.user } }) },
}) }));
import { GET } from "@/app/api/vouchers/limits/route";

type Rows = Record<string, Record<string, unknown>[]>;
function fake(rows: Rows, failing?: string) {
  const filters: [string, string, unknown][] = [];
  const client = { from(table: string) {
    const result = failing === table ? { data: null, count: null, error: { message: "secret detail" } }
      : { data: rows[table] ?? [], count: (rows[table] ?? []).length, error: null };
    const q: Record<string, unknown> = { then: (ok: (r: unknown) => unknown) => Promise.resolve(result).then(ok) };
    for (const method of ["select", "order", "range", "or", "ilike", "in", "gte"]) q[method] = (a: string, b: unknown) => { filters.push([table, method, b ?? a]); return q; };
    q.eq = (column: string, value: unknown) => { filters.push([table, `eq:${column}`, value]); return q; };
    q.maybeSingle = async () => ({ data: result.data?.[0] ?? null, error: result.error });
    return q;
  } };
  return { client: client as unknown as SupabaseClient, filters };
}
// Made-up cards, amounts and codes.
const card = (id: string, product_key: string, last4: string) => ({ id, product_key, last4, nickname: null, anniversary_date: null });
const txn = (id: string, last4: string, amount: string, at: string, body: string, p: object = {}) =>
  ({ id, card_last4: last4, amount_inr: amount, txn_at: at, txn_type: "debit", merchant: null, raw_body: body, gmail_message_id: `mail-${id}`, ...p });
const rows: Rows = {
  cards: [card("i", "hdfc_infinia", "0001"), card("e", "icici_emeralde_private_metal", "0002"), card("a", "axis_magnus_burgundy", "0003")],
  user_settings: [{ last_gmail_sync_at: "2026-12-20T00:00:00Z" }],
  transactions: [
    txn("gyftr", "0001", "3000.00", "2026-12-05T06:00:00Z", "Rs.3000 is debited towards GYFTR VIA SMARTBUY on 05 Dec, 2026"),
    txn("myntra", "0001", "1500.00", "2026-12-06T06:00:00Z", "Rs.1500 is debited towards MYNTRA VIA SMARTBUY on 06 Dec, 2026", { merchant: "Myntra" }),
    txn("cafe", "0001", "900.00", "2026-12-07T06:00:00Z", "Rs.900 is debited towards CORNER CAFE on 07 Dec, 2026. Earn 10X on SmartBuy", { merchant: "Corner Cafe" }),
    txn("ishop", "0002", "2000.00", "2026-12-08T04:09:00Z", "Info: REWARD360 GLOBAL SERVI. The Available limit", { merchant: "iShop" }),
  ],
  gmail_seen_messages: [{ gmail_message_id: "booking", raw_from: "donotreply@ishoprewards.com",
    raw_subject: "Your Hotel Booking with iShop is Successful - Order Reference Number ISIMADEUP1", raw_body: "Order Date 08 December 2026 09:38:02 Amount Paid ₹2,000.00" }],
  vouchers: [
    { id: "v1", brand: "Starbucks", brand_key: "starbucks", face_value: "3000", code: "MADEUP1", purchased_at: "2026-12-05T06:00:00Z", txn_id: "gyftr", gmail_message_id: "g1" },
    { id: "v2", brand: "Starbucks", brand_key: "starbucks", face_value: "3000", code: "MADEUP1", purchased_at: "2026-12-06T06:00:00Z", txn_id: null, gmail_message_id: "g2" },
  ],
};
const now = new Date("2026-12-10T06:00:00Z");
beforeEach(() => { mocks.user = null; mocks.client = null; });
afterEach(() => vi.restoreAllMocks());

it("counts only portal charges, per card, and explains the rest of the wallet", async () => {
  const { client, filters } = fake(rows);
  const data = await loadVoucherLimits(client, "owner", now);
  const used = Object.fromEntries(data.cards.map(c => [c.id, monthUsage(VOUCHER_LIMITS[c.product_key], c.charges, "2026-12")!]));
  expect(used.i.voucher).toEqual({ used: 400, cap: 3_000 });
  expect(used.i.total.used).toBe(600);
  expect(used.i.charges.map(c => [c.label, c.detail])).toEqual([["Voucher", "Starbucks"], ["Myntra", null]]);
  expect(used.e.charges.map(c => [c.label, c.bonus])).toEqual([["Hotel", 660]]);
  expect(data.others.map(o => o.product_key)).toEqual(["axis_magnus_burgundy"]);
  expect(data.last_sync).toBe("2026-12-20T00:00:00Z");
  for (const table of ["cards", "user_settings", "transactions", "gmail_seen_messages", "vouchers"]) expect(filters).toContainEqual([table, "eq:user_id", "owner"]);
});
it("never sends email text, senders or voucher codes to the browser", async () => {
  const sent = JSON.stringify(await loadVoucherLimits(fake(rows).client, "owner", now));
  for (const secret of ["debited", "REWARD360", "ishoprewards", "MADEUP1", "ISIMADEUP1", "raw_"]) expect(sent).not.toContain(secret);
});
it("matches one iShop booking to only one card and uses a linked copy without counting it twice", async () => {
  const sample = structuredClone(rows);
  sample.cards.push(card("e2", "icici_emeralde_private_metal", "0004"));
  sample.transactions.push(txn("i2", "0004", "2000.00", "2026-12-08T04:11:00Z", "Info: REWARD360 GLOBAL SERVI. The Available", { merchant: "iShop" }));
  sample.gmail_seen_messages[0].raw_subject = "Your Shopping Voucher Booking with iShop is Successful - Order Reference Number ISIMADEUP1";
  const receipt = { id: "wallet-a", brand: "Example", brand_key: "example", face_value: "2000", code: "FICTION0001",
    purchased_at: "2026-12-08T04:08:00Z", txn_id: null, gmail_message_id: "booking" };
  sample.vouchers.push(receipt);
  sample.vouchers.push({ ...receipt, id: "wallet-copy", gmail_message_id: "second-copy", purchased_at: "2026-12-09T04:08:00Z" });
  sample.vouchers[0].txn_id = null;
  sample.vouchers[1].txn_id = "gyftr";
  const data = await loadVoucherLimits(fake(sample).client, "owner", now);
  const cardCharges = (id: string) => data.cards.find(card => card.id === id)!.charges;
  expect(cardCharges("i").find(charge => charge.kind === "voucher")).toMatchObject({ voucherCount: 1, issuedVoucherIds: ["v1"] });
  expect(cardCharges("e")[0]).toMatchObject({ kind: "voucher", voucherCount: 1, issuedVoucherIds: ["wallet-a"] });
  expect(cardCharges("e2")[0]).toMatchObject({ kind: "other" });
  expect(JSON.stringify(data)).not.toMatch(/FICTION0001|ISIMADEUP1|second-copy/);
});
it.each(["cards", "user_settings", "transactions", "gmail_seen_messages", "vouchers"])("fails out loud rather than showing room it can't be sure of: %s", async table => {
  await expect(loadVoucherLimits(fake(rows, table).client, "owner", now)).rejects.toThrow(/Please retry/);
});
it("a wallet with no voucher-earning card needs no purchase lookup", async () => {
  const { client, filters } = fake({ cards: [card("a", "axis_magnus_burgundy", "0003")] });
  expect((await loadVoucherLimits(client, "owner", now)).cards).toEqual([]);
  expect(filters.some(([table]) => table === "transactions")).toBe(false);
});
it("the route needs a sign-in and hides database errors", async () => {
  mocks.client = fake(rows).client;
  expect((await GET()).status).toBe(401);
  mocks.user = { id: "owner" };
  const ok = await GET();
  expect([ok.status, ok.headers.get("Cache-Control")]).toEqual([200, "private, no-store"]);
  mocks.client = fake(rows, "transactions").client;
  const bad = await GET();
  expect(bad.status).toBe(503);
  expect(JSON.stringify(await bad.json())).not.toContain("secret detail");
});
