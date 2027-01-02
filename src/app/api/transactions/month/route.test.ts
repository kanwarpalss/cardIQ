import { afterEach, beforeEach, expect, it, vi } from "vitest";

// Synthetic database responses, with the signed-in user's filters recorded.
const world = vi.hoisted(() => ({
  user: { id: "demo-user" } as { id: string } | null,
  rows: [] as { card_last4: string; amount_inr: string | number; txn_type: "debit" | "credit"; txn_at: string }[],
  pageError: false,
  queries: [] as unknown[][],
}));
const card = { id: "demo-card", last4: "0123", nickname: null, product_key: "example" };

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: world.user } }) },
    from: (table: string) => {
      world.queries.push([table]);
      let min = "", max = "";
      const query = {
        select: (columns: string) => { world.queries.push([table, "select", columns]); return query; },
        eq: (...args: string[]) => { world.queries.push([table, "eq", ...args]); return query; },
        gte: (column: string, value: string) => { min = value; world.queries.push([table, "gte", column, value]); return query; },
        lte: (column: string, value: string) => { max = value; world.queries.push([table, "lte", column, value]); return query; },
        order: (column: string) => { world.queries.push([table, "order", column]); return query; },
        range: async (from: number, to: number) => {
          world.queries.push([table, "range", from, to]);
          if (from > 0 && world.pageError) return { data: null, count: null, error: { message: "page failure" } };
          const dateScoped = world.rows.filter(row => row.txn_at >= min && row.txn_at <= max);
          return { data: dateScoped.slice(from, to + 1), count: dateScoped.length, error: null };
        },
        maybeSingle: async () => ({ data: null, error: null }),
        then: (resolve: (value: unknown) => void) => resolve({ data: [card], error: null }),
      };
      return query;
    },
  }),
}));

import { GET } from "./route";

const START = "2026-10-31T18:30:00.000Z";
const NOW = "2026-11-03T12:00:00.000Z";
const read = (from = START) => GET(new Request(`http://localhost/api/transactions/month?start=${encodeURIComponent(from)}`));
const row = (amount_inr: string | number, txn_at = START, txn_type: "debit" | "credit" = "debit") => ({
  card_last4: "0123", amount_inr, txn_at, txn_type,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(NOW) });
  Object.assign(world, { user: { id: "demo-user" }, rows: [], pageError: false, queries: [] });
});
afterEach(() => vi.useRealTimers());

it("returns only the requested local month summary with exact cutoff and same-user reads", async () => {
  world.rows = [row("11.00"), row(0), row(4, NOW, "credit"), row(-5), row(NaN),
    row(100, "2026-10-31T18:29:59.999Z"), row(100, "2026-11-03T12:00:00.001Z")];
  const response = await read();
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  expect(await response.json()).toEqual({
    monthStart: START, month: { spend: 11, refunds: 4, count: 3, perCard: { "0123": 11 } }, cards: [card], lastSync: null,
  });
  expect(world.queries.filter(query => query.length === 1)).toEqual([["transactions"], ["cards"], ["user_settings"]]);
  for (const table of ["transactions", "cards", "user_settings"]) {
    expect(world.queries).toContainEqual([table, "eq", "user_id", "demo-user"]);
  }
});

it("counts what the statement billed, not what the alert said, once there is one", async () => {
  world.rows = [{ ...row(900), statement_amount_inr: 850.5, statement_txn_on: "2026-11-01" } as never, row(100)];
  expect((await (await read()).json()).month).toMatchObject({ spend: 950.5, perCard: { "0123": 950.5 } });
});

it("reads beyond the page cap with a stable tie-breaker and refuses partial results", async () => {
  world.rows = Array.from({ length: 1001 }, () => row(1));
  expect((await (await read()).json()).month).toMatchObject({ spend: 1001, count: 1001 });
  expect(world.queries).toContainEqual(["transactions", "order", "id"]);
  expect(world.queries).toContainEqual(["transactions", "range", 1000, 1999]);
  world.pageError = true;
  const response = await read();
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: "Couldn't load this month's spending." });
});

it.each(["", "garbage", "2026-09-01T00:00:00.000Z", "2026-11-04T00:00:00.000Z"])("rejects a malformed or unbounded start %j", async (start) => {
  expect((await read(start)).status).toBe(400);
  expect(world.queries).toEqual([]);
});

it("requires a signed-in user before reading anything", async () => {
  world.user = null;
  expect((await read()).status).toBe(401);
  expect(world.queries).toEqual([]);
});
