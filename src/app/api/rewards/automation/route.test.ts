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
it("removes only voucher alerts covered by the caller’s current used decision", async () => {
  mocks.user = { id: "owner-A" };
  const used = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
  const open = "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
  const s = emptyRewardsState("owner-A");
  s.alerts = [used, open].map(id => ({
    id: `voucher:${id}:2026-12-31`, title: id, severity: "warning", detail: "Voucher expiry",
  }));
  mocks.load.mockResolvedValue(s);
  const vouchers = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockResolvedValue({ data: [{ id: used }], error: null }) };
  const decisions = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockResolvedValue({ data: [], error: null }) };
  mocks.from.mockImplementation(table => table === "vouchers" ? vouchers : decisions);
  const report = await (await GET()).json();
  expect(report.report.alerts.map((row: { title: string }) => row.title)).toEqual([open]);
  expect(vouchers.eq).toHaveBeenCalledWith("user_id", "owner-A");
  expect(vouchers.eq).toHaveBeenCalledWith("wallet_status", "used");
});
