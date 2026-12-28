import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({
  user: { id: "user-1" } as { id: string } | null,
  error: null as { message: string; code?: string } | null,
  down: false,
  calls: [] as { table: string; action: string; row?: Record<string, unknown>; id?: string }[],
}));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => {
    if (world.down) throw new Error("offline");
    return {
      auth: { getUser: async () => ({ data: { user: world.user } }) },
      from: (table: string) => {
        const change = (action: string) => (row?: Record<string, unknown>) => {
          const call: (typeof world.calls)[number] = { table, action, row };
          world.calls.push(call);
          const done = Promise.resolve({ error: world.error });
          return Object.assign(done, { eq: (_: string, id: string) => { call.id = id; return done; } });
        };
        return { insert: change("insert"), update: change("update"), delete: change("delete") };
      },
    };
  },
}));
import { EMPTY_ACCOUNT } from "@/lib/points/accounts";
import { removeAccount, removeCardBalance, saveAccount, saveCardBalance, saveDeal, setCertificateStatus } from "./saves";

const CARD = { id: "m", product_key: "axis_magnus_burgundy" };
const form = (over = {}) => ({ balance: "5,00,000", as_of: "2026-12-28", expires_on: "", notes: "", ...over });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-27T19:00:00Z") }); // already the 28th in India
  Object.assign(world, { user: { id: "user-1" }, error: null, down: false, calls: [] });
});
afterEach(() => vi.useRealTimers());

describe("a card balance", () => {
  it("adds a new dated entry and never edits an old one", async () => {
    expect(await saveCardBalance(CARD, form())).toBeNull();
    expect(world.calls).toEqual([{ table: "reward_balances", action: "insert", row: {
      user_id: "user-1", card_id: "m", program: "EDGE Rewards", balance: 500000, as_of: "2026-12-28", points_expire_on: null, notes: null } }]);
  });
  it.each([
    [{ balance: "" }, "Type the balance as a whole number."],
    [{ balance: "abc" }, "Type the balance as a whole number."],
    [{ as_of: "2026-02-30" }, "That date isn’t a real day."],
    [{ expires_on: "soon" }, "That date isn’t a real day."],
    [{ as_of: "2026-12-29" }, "The balance date can’t be in the future."],
  ])("%o is refused before anything is saved", async (over, message) => {
    expect(await saveCardBalance(CARD, form(over))).toBe(message);
    expect(world.calls).toEqual([]);
  });
});

describe("an account", () => {
  it("adds a new one to him, and changes an existing one in place", async () => {
    await saveAccount({ ...EMPTY_ACCOUNT, program_name: "KrisFlyer", balance: "60000" }, null);
    expect(world.calls[0]).toMatchObject({ table: "loyalty_accounts", action: "insert", row: { user_id: "user-1", points_balance: 60000 } });
    const before = { id: "k", program_name: "KrisFlyer", program_type: "airline" as const, member_id: null, tier: null, tier_expires_on: null, points_balance: 60000,
      points_expire_on: null, linked_card: null, notes: null, updated_at: "2026-12-01T00:00:00Z" };
    await saveAccount({ ...EMPTY_ACCOUNT, program_name: "KrisFlyer", balance: "61000" }, before);
    expect(world.calls[1]).toMatchObject({ action: "update", id: "k", row: { points_balance: 61000 } });
    await saveAccount({ ...EMPTY_ACCOUNT, program_name: "KrisFlyer", owner: "Asha", points_expire_on: "2028-02-29" }, null);
    expect(world.calls[2]).toMatchObject({ action: "insert", row: { owner: "Asha", points_expire_on: "2028-02-29", expiry_as_of: "2026-12-28", expiry_worked_out: false } });
  });
});

it("removes and changes only the row it was given", async () => {
  await removeAccount("k");
  await removeCardBalance("b1");
  await setCertificateStatus("v1", "used");
  expect(world.calls.map(({ table, action, id }) => [table, action, id])).toEqual([
    ["loyalty_accounts", "delete", "k"], ["reward_balances", "delete", "b1"], ["perk_vouchers", "update", "v1"]]);
});

describe("when saving fails", () => {
  it("signed out, refused, or offline: one plain line, never silence", async () => {
    world.user = null;
    expect(await removeAccount("k")).toBe("You’ve been signed out. Sign in again, then save.");
    expect(world.calls).toEqual([]);
    world.user = { id: "user-1" };
    world.error = { message: "permission denied" };
    expect(await removeAccount("k")).toBe("Couldn’t save that: permission denied");
    world.down = true;
    expect(await removeAccount("k")).toBe("Couldn’t reach cardIQ. Check your connection and try again.");
  });
  it("adding a deal twice says so in words", async () => {
    world.error = { message: "duplicate key value violates unique constraint", code: "23505" };
    expect(await saveDeal({} as Parameters<typeof saveDeal>[0])).toBe("That deal is already on your list.");
  });
});
