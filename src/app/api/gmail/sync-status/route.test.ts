import { beforeEach, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  signedIn: true,
  rows: [] as { sender: string; last_internal_date: number | null }[],
  cursorKeys: [] as string[],
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: fixture.signedIn ? { id: "fixture" } : null } }) },
    from(table: string) {
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => ({ data: table === "user_settings" ? { gmail_user: "fixture@example.invalid", gmail_app_password_encrypted: "fixture" } : null }),
        in: async (column: string, values: string[]) => {
          expect(table).toBe("gmail_sync_state");
          expect(column).toBe("sender");
          fixture.cursorKeys = values;
          return { data: fixture.rows, error: null };
        },
      };
      return query;
    },
  }),
}));

import { GET } from "./route";

beforeEach(() => {
  fixture.signedIn = true;
  fixture.rows = [];
  fixture.cursorKeys = [];
});

it("asks before starting either history import if only the bank cursor exists", async () => {
  fixture.rows = [{ sender: "_all", last_internal_date: 1 }];

  expect(await (await GET()).json()).toMatchObject({ hasCursor: false, decision: { action: "prompt" } });
  expect(fixture.cursorKeys).toEqual(["_all", "_orders"]);
});

it("offers a normal incremental sync when both cursors are present", async () => {
  fixture.rows = [{ sender: "_orders", last_internal_date: 1 }, { sender: "_all", last_internal_date: 1 }];

  expect(await (await GET()).json()).toMatchObject({ hasCursor: true, decision: { action: "sync" } });
});

it("refuses a signed-out request before reading a cursor", async () => {
  fixture.signedIn = false;

  expect((await GET()).status).toBe(401);
  expect(fixture.cursorKeys).toEqual([]);
});
