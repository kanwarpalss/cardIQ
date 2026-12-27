import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const mocks = vi.hoisted(() => ({
  user: null as { id: string } | null,
  read: vi.fn(),
  admin: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: mocks.user }, error: null }) } }),
}));
vi.mock("@/lib/rewards/storage", () => ({ loadRewardsState: mocks.read }));
vi.mock("@/lib/rewards/runtime", () => ({ rewardsAdminClient: mocks.admin }));

describe("partner expiry evidence API", () => {
  beforeEach(() => { vi.resetAllMocks(); mocks.user = null; });

  it("never reads private storage for an anonymous visitor", async () => {
    const result = await GET();
    expect(result.status).toBe(401);
    expect(result.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.read).not.toHaveBeenCalled();
  });

  it("reads only the signed-in owner and returns the allowed expiry fields", async () => {
    mocks.user = { id: "owner" };
    mocks.read.mockResolvedValue({
      readings: [{
        program: "krisflyer", as_of: "2026-12-01", balance: 900, account_tail: "123456",
        source: { id: "private-id", title: "private title", at: "2026-12-02T02:00:00Z" },
        batches: [{ on: "2027-04-30", amount: 300 }],
      }],
    });
    const result = await GET();
    expect(mocks.read).toHaveBeenCalledWith(undefined, "owner");
    expect(result.headers.get("cache-control")).toBe("private, no-store");
    expect(await result.json()).toEqual({
      expiries: [{ program: "krisflyer", asOf: "2026-12-01", batches: [{ on: "2027-04-30", amount: 300 }] }],
    });
  });

  it("offers a retry when the statement store fails", async () => {
    mocks.user = { id: "owner" };
    mocks.read.mockRejectedValue(Error("private storage error"));
    const result = await GET();
    expect(result.status).toBe(503);
    expect(await result.json()).toEqual({ error: "Couldn’t load expiry statements." });
  });
});
