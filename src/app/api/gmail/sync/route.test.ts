import { beforeEach, expect, it, vi } from "vitest";

// Synthetic mailbox and database fixtures exercise the real route streams.
const fixture = vi.hoisted(() => ({
  search: vi.fn<() => Promise<string[]>>(),
  fetchMessage: vi.fn<(id: string) => Promise<unknown>>(),
  close: vi.fn(),
  reconcile: vi.fn(),
  reads: [] as { table: string; owner: string; ids: string[] }[],
  tables: [] as string[],
  writes: [] as { table: string; rows: Record<string, unknown>[] }[],
  seen: [] as string[],
  legacy: [] as string[],
  failedId: "",
}));

vi.mock("@/lib/crypto", () => ({ decrypt: (value: string) => value }));
vi.mock("@/lib/gmail/mail-source", () => ({ pickMailSource: () => fixture }));
vi.mock("@/lib/order-workflow-store", () => ({ reconcileOrderWorkflow: fixture.reconcile }));
vi.mock("@/lib/parsers/registry", () => ({ parseTxnEmailWithFallback: () => ({
  card_last4: "0123", amount_inr: 14, merchant_raw: "Example Shop", txn_type: "debit", txn_at: new Date("2026-11-10T00:00:00Z"),
}) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "demo-user" } } }) },
    from: (table: string) => {
      fixture.tables.push(table);
      let owner = "";
      const result = { data: [], error: null };
      const query = {
        select: () => query,
        eq: (column: string, value: string) => { if (column === "user_id") owner = value; return query; },
        range: () => query,
        limit: () => query,
        single: async () => ({ data: { gmail_user: "sample@example.invalid", gmail_app_password_encrypted: "fixture" } }),
        maybeSingle: async () => ({
          data: table === "transactions" ? { id: "inserted-transaction" } : null, error: null,
        }),
        in: async (column: string, ids: string[]) => {
          expect(column).toBe("gmail_message_id");
          fixture.reads.push({ table, owner, ids });
          if (ids.includes(fixture.failedId)) return { data: null, error: { code: "57014", message: "statement timeout" } };
          const rows = table === "gmail_seen_messages" ? fixture.seen : fixture.legacy;
          return { data: rows.filter(id => ids.includes(id)).map(gmail_message_id => ({ gmail_message_id })), error: null };
        },
        upsert: (input: Record<string, unknown> | Record<string, unknown>[]) => {
          fixture.writes.push({ table, rows: Array.isArray(input) ? input : [input] });
          return query;
        },
        insert: () => query,
        update: () => query,
        then: (onFulfilled: (value: unknown) => void) => onFulfilled(result),
      };
      return query;
    },
  }),
}));

import { POST as bankSync } from "./route";
import { POST as orderSync } from "../orders/sync/route";

async function runSync(kind: "transactions" | "orders") {
  const handler = kind === "orders" ? orderSync : bankSync;
  const response = await handler(new Request("http://localhost/api/gmail/sync", { method: "POST", body: "{}" }));
  expect(response.status).toBe(200);
  return (await response.text()).trim().split("\n").map(line => JSON.parse(line)).at(-1);
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(fixture, { reads: [], tables: [], writes: [], seen: [], legacy: [], failedId: "" });
  fixture.fetchMessage.mockImplementation(async id => ({
    id, from: "sender@example.invalid", subject: "Synthetic test email", textBody: "", htmlBody: "", snippet: "",
    internalDate: Date.parse("2026-11-10T00:00:00Z"), dateHeader: null, attachments: [],
  }));
  fixture.reconcile.mockResolvedValue({
    stats: { matched: 0, pending: 0, duplicates: 0, voucherFunding: 0 }, orders: [], orderWrites: [], voucherWrites: [],
  });
});

it("doesn't load bank parsing data when Gmail lists no new messages", async () => {
  fixture.search.mockResolvedValue([]);
  expect(await runSync("transactions")).toMatchObject({ status: "done", fetched: 0 });
  expect(fixture.tables.sort()).toEqual(["gmail_refresh_jobs", "gmail_sync_state", "user_settings"]);
  expect(fixture.fetchMessage).not.toHaveBeenCalled();
  expect(fixture.writes).toEqual([]);
});

it.each(["transactions", "orders"] as const)("%s fetches each new ID once, preserving Gmail order", async kind => {
  fixture.search.mockResolvedValue(["01", "ffffffffffffffff", "a2", "01", "b3"]);
  fixture.seen = ["ffffffffffffffff"];
  fixture.legacy = ["a2"];
  expect(await runSync(kind)).toMatchObject({ status: "done", fetched: 2 });
  expect(fixture.fetchMessage.mock.calls).toEqual([["01"], ["b3"]]);
  expect(fixture.reads.map(read => read.table).sort()).toEqual(["gmail_seen_messages", kind].sort());
  expect(fixture.reads.every(read => read.owner === "demo-user" && read.ids.length === 4)).toBe(true);
  expect(fixture.writes.find(write => write.table === "gmail_seen_messages")?.rows.map(row => row.gmail_message_id))
    .toEqual(["01", "b3"]);
  if (kind === "transactions") {
    expect(fixture.writes.filter(write => write.table === "transactions")).toHaveLength(2);
  }
});

it.each(["transactions", "orders"] as const)("%s stops before fetching a body or writing a cursor on a late lookup failure", async kind => {
  const ids = Array.from({ length: 1201 }, (_, index) => (0x1000000 + index).toString(16));
  fixture.search.mockResolvedValue(ids);
  fixture.failedId = ids.at(-1)!;
  expect(await runSync(kind)).toMatchObject({ status: "error", message: expect.stringContaining("Please try again") });
  expect(fixture.reads.filter(read => read.table === "gmail_seen_messages").flatMap(read => read.ids)).toEqual(ids);
  expect(fixture.reads.every(read => read.ids.length <= 200)).toBe(true);
  expect(fixture.fetchMessage).not.toHaveBeenCalled();
  expect(fixture.reconcile).not.toHaveBeenCalled();
  expect(fixture.writes).toEqual([]);
  expect(fixture.close).toHaveBeenCalledOnce();
});

it.each([[], ["a1"]].map(ids => ({ ids })))("reconciles orders after a successful lookup with no unread IDs ($ids)", async ({ ids }) => {
  fixture.search.mockResolvedValue(ids);
  fixture.seen = ["a1"];
  expect(await runSync("orders")).toMatchObject({ fetched: 0, status: "done" });
  expect(fixture.fetchMessage).not.toHaveBeenCalled();
  expect(fixture.reconcile).toHaveBeenCalledOnce();
  if (ids.length === 0) expect(fixture.reads).toEqual([]);
});
