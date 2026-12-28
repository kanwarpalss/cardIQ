import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ user: null as { id: string } | null, from: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: mocks.user } }) }, from: mocks.from,
}) }));
import { PATCH, POST } from "./route";

const id = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
const endpoint = "https://cardiq.test/api/vouchers";
const request = (method: string, body: object) => new Request(endpoint, {
  method, body: JSON.stringify(body), headers: { "Content-Type": "application/json" },
});
const owner = "user-a";

beforeEach(() => { mocks.user = { id: owner }; mocks.from.mockReset(); });

it("rejects an unauthorized or invalid usage update before touching storage", async () => {
  mocks.user = null;
  expect((await PATCH(request("PATCH", { kind: "purchased", id, action: "usage", value: "used" }))).status).toBe(401);
  mocks.user = { id: owner };
  expect((await PATCH(request("PATCH", { kind: "purchased", id, action: "usage", value: "likely-used" }))).status).toBe(400);
  expect(mocks.from).not.toHaveBeenCalled();
});

it("writes only the requested column and uses the signed-in owner for every patch", async () => {
  const chain = { update: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: { id }, error: null }) };
  mocks.from.mockReturnValue(chain);
  for (const [action, value] of [["star", true], ["usage", "used"], ["usage", null]]) {
    expect((await PATCH(request("PATCH", { kind: "purchased", id, action, value, user_id: "foreign" }))).status).toBe(200);
  }
  expect(chain.update.mock.calls).toEqual([[{ wallet_starred: true }], [{ wallet_status: "used" }], [{ wallet_status: null }]]);
  expect(chain.eq.mock.calls).toEqual([["user_id", owner], ["id", id], ["user_id", owner], ["id", id], ["user_id", owner], ["id", id]]);
  chain.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
  expect((await PATCH(request("PATCH", { kind: "saved", id, action: "star", value: false }))).status).toBe(404);
});

it("retries the same saved voucher ID without rewriting any existing row", async () => {
  const chain = { upsert: vi.fn().mockResolvedValue({ error: null }), eq: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: { id }, error: null }) };
  mocks.from.mockReturnValue(chain);
  const body = { id, user_id: "foreign", voucher: { brand: "Café", expires_on: "", notes: "Unknown expiry" } };
  expect((await POST(request("POST", body))).status).toBe(201);
  expect((await POST(request("POST", body))).status).toBe(201);
  expect(chain.upsert).toHaveBeenCalledTimes(2);
  expect(chain.upsert).toHaveBeenLastCalledWith(expect.objectContaining({ id, user_id: owner, expires_on: null }),
    { onConflict: "id", ignoreDuplicates: true });
});

it("reports exactly which requested vouchers were saved when a table update fails", async () => {
  const chain = () => ({ update: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(), select: vi.fn() });
  const purchased = chain();
  purchased.select.mockResolvedValue({ data: [{ id }], error: null });
  const saved = chain();
  saved.select.mockRejectedValue(new Error("injected saved voucher failure"));
  mocks.from.mockImplementation(table => table === "vouchers" ? purchased : saved);
  const result = await PATCH(request("PATCH", { action: "bulk-usage", value: "unused",
    user_id: "foreign", targets: [{ kind: "purchased", id }, { kind: "saved", id }, { kind: "purchased", id }] }));
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({
    updated: [{ kind: "purchased", id }], skipped: 1, error: "Some voucher changes couldn’t be saved.",
  });
  expect(purchased.update).toHaveBeenCalledWith({ wallet_status: "unused" });
  expect(saved.update).toHaveBeenCalledWith({ status: "unused", wallet_reviewed: true, updated_at: expect.any(String) });
  expect(purchased.eq).toHaveBeenCalledWith("user_id", owner);
  expect(saved.eq).toHaveBeenCalledWith("user_id", owner);
  expect(purchased.in.mock.calls).toEqual([["id", [id]]]);
  expect(saved.in.mock.calls).toEqual([["id", [id]], ["status", ["used", "unused"]]]);
});

it.each([[], [{ kind: "voucher", id }], [{ kind: "saved", id: "bad" }],
  Array(101).fill({ kind: "purchased", id })].map(targets => ({ targets })))("rejects invalid bulk target lists before writing", async ({ targets }) => {
  const result = await PATCH(request("PATCH", { action: "bulk-usage", value: "used", targets }));
  expect(result.status).toBe(400);
  expect(mocks.from).not.toHaveBeenCalled();
});
