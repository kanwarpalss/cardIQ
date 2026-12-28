import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PriceRun } from "@/lib/award-prices/saved";

const world = vi.hoisted(() => ({
  user: { id: "user-1" } as { id: string } | null,
  key: "locked" as string | null,
  runs: [] as unknown[],
  result: { ok: true, found: 3, summary: "3 prices confirmed", costUsd: 0.01, rejected: [] as string[] },
  crash: null as Error | null,
  asked: [] as unknown[],
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: world.user } }) },
    from: () => {
      const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: { anthropic_key_encrypted: world.key }, error: null }) };
      return query;
    },
  }),
}));
vi.mock("@/lib/crypto", () => ({ decrypt: () => "made-up-key" }));
vi.mock("@/lib/award-prices/refresh", async (original) => ({
  ...await original<typeof import("@/lib/award-prices/refresh")>(),
  loadRuns: async () => world.runs,
  refreshPlace: async (_sb: unknown, _client: unknown, uid: string, place: unknown, trigger: string) => {
    world.asked.push([uid, place, trigger]);
    if (world.crash) throw world.crash;
    return world.result;
  },
}));
import { BUTTON_LIMIT } from "@/lib/award-prices/refresh";
import { POST } from "./route";

const ask = async (body: unknown) => {
  const res = await POST(new Request("http://localhost/api/rewards/prices", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));
  return { status: res.status, body: await res.json() as Record<string, unknown> };
};
const run = (over: Partial<PriceRun> = {}): PriceRun => ({ kind: "flight", place: "BLR>SIN", trigger: "button", started_at: new Date(Date.now() - 3600000).toISOString(),
  finished_at: new Date(Date.now() - 3500000).toISOString(), ok: true, found: 3, summary: "", cost_usd: 0.01, ...over });
const FLY = { kind: "flight", from: "BLR", to: "SIN" };

beforeEach(() => {
  Object.assign(world, { user: { id: "user-1" }, key: "locked", runs: [], crash: null, asked: [], result: { ok: true, found: 3, summary: "3 prices confirmed", costUsd: 0.01, rejected: ["a page said nothing"] } });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

it("checks one route or one city, and returns only what the screen shows", async () => {
  expect(await ask(FLY)).toEqual({ status: 200, body: { ok: true, found: 3, summary: "3 prices confirmed" } });
  await ask({ kind: "hotel", place: "Singapore" });
  expect(world.asked).toEqual([["user-1", { kind: "flight", place: "BLR>SIN" }, "button"], ["user-1", { kind: "hotel", place: "SIN" }, "button"]]);
});

it("refuses a place it can't read, without spending anything", async () => {
  for (const bad of ["not json", null, {}, { kind: "flight", from: "BLR" }, { kind: "flight", from: "BLR", to: "Bengaluru" }, { kind: "hotel", place: "42" }, { kind: "hotel", place: { a: 1 } }, { ...FLY, kind: "train" }]) {
    expect((await ask(bad)).status, JSON.stringify(bad)).toBe(400);
  }
  expect(world.asked).toEqual([]);
});

it("needs a sign-in and a key", async () => {
  world.key = null;
  expect(await ask(FLY)).toMatchObject({ status: 409, body: { error: expect.stringContaining("Add your Anthropic key") } });
  world.user = null;
  expect((await ask(FLY)).status).toBe(401);
  expect(world.asked).toEqual([]);
});

it("won't run the same check twice at once, but another place is fine", async () => {
  world.runs = [run({ finished_at: null, started_at: new Date(Date.now() - 20000).toISOString() })];
  expect(await ask(FLY)).toMatchObject({ status: 409, body: { error: "Bengaluru to Singapore is already being checked." } });
  expect((await ask({ kind: "hotel", place: "SIN" })).status).toBe(200);
});

it("stops at the day's limit, counting only button presses in the last 24 hours", async () => {
  const day = 86400000;
  world.runs = [...Array.from({ length: BUTTON_LIMIT - 1 }, () => run()), run({ trigger: "monthly" }), run({ started_at: new Date(Date.now() - day - 1000).toISOString() })];
  expect((await ask(FLY)).status).toBe(200);
  world.runs.push(run());
  expect((await ask(FLY)).status).toBe(429);
});

it("a failed check is a failure, with its reason; a crash gives a plain line", async () => {
  world.result = { ok: false, found: 0, summary: "Your Anthropic account is out of credit.", costUsd: 0, rejected: [] };
  expect(await ask(FLY)).toMatchObject({ status: 502, body: { ok: false, summary: "Your Anthropic account is out of credit." } });
  world.crash = new Error("relation does not exist");
  const { status, body } = await ask(FLY);
  expect([status, body.error]).toEqual([503, "Couldn’t check prices. Please try again."]);
});
