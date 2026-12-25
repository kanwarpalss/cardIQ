import { beforeEach, expect, it, vi } from "vitest";
import { emptyRewardsState } from "@/lib/rewards/types";

const mocks = vi.hoisted(() => ({ user: null as null | { id: string }, load: vi.fn(), admin: vi.fn(), from: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: mocks.user }, error: null }) }, from: mocks.from,
}) }));
vi.mock("@/lib/rewards/runtime", () => ({ rewardsAdminClient: mocks.admin }));
vi.mock("@/lib/rewards/storage", async (original) => ({ ...await original<typeof import("@/lib/rewards/storage")>(), loadRewardsState: mocks.load }));
import { GET } from "./route";

beforeEach(() => {
  vi.clearAllMocks(); mocks.user = null; mocks.admin.mockReturnValue("admin");
  mocks.from.mockReturnValue({ select: () => ({ eq: () => ({ in: async () => ({ data: [], error: null }) }) }) });
});
it("unauthenticated requests cannot read the private audit", async () => {
  expect((await GET()).status).toBe(401); expect(mocks.admin).not.toHaveBeenCalled(); expect(mocks.load).not.toHaveBeenCalled();
});
it("derives the owner from the authenticated user and returns only safe report fields", async () => {
  mocks.user = { id: "owner-A" };
  const s = emptyRewardsState("owner-A"); s.axis_links = [{ account_tail: "1234", card_id: "private-card" }];
  mocks.load.mockResolvedValue(s);
  const res = await GET(), json = await res.json();
  expect(mocks.load).toHaveBeenCalledWith("admin", "owner-A");
  expect(res.headers.get("cache-control")).toContain("no-store");
  expect(JSON.stringify(json)).not.toContain("private-card"); expect(json.report).not.toHaveProperty("user_id");
});
it("corrupt audit/source failures cannot produce a successful healthy response", async () => {
  mocks.user = { id: "owner-A" }; mocks.load.mockRejectedValue(new Error("secret private storage error"));
  const res = await GET();
  expect(res.status).toBe(503); expect(JSON.stringify(await res.json())).not.toContain("secret private");
});
