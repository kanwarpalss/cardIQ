import { beforeEach, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

const fixture = vi.hoisted(() => ({
  cursors: [] as { sender: string; last_internal_date: number }[],
  runBank: vi.fn(), runOrders: vi.fn(), claim: vi.fn(), finish: vi.fn(), mail: { close: vi.fn() },
  steps: [] as string[],
}));
vi.mock("../crypto", () => ({ decrypt: () => "fixture" }));
vi.mock("./mail-source", () => ({ pickMailSource: () => fixture.mail }));
vi.mock("./sync-bank", () => ({ syncBank: fixture.runBank }));
vi.mock("./sync-orders", () => ({ syncOrders: fixture.runOrders }));
vi.mock("./refresh-jobs", () => ({
  readRefreshJob: () => ({}), shouldRefresh: () => true, claimRefresh: fixture.claim,
}));

import { refreshIfDue } from "./refresh-worker";

const db = { from(table: string) {
  const query = {
    select: () => query, eq: () => query,
    in: async () => ({ data: table === "gmail_sync_state" ? fixture.cursors : [], error: null }),
    single: async () => ({ data: { gmail_user: "fixture@example.invalid", gmail_app_password_encrypted: "fixture" }, error: null }),
  };
  return query;
} } as unknown as SupabaseClient;

beforeEach(() => {
  vi.clearAllMocks();
  fixture.steps = [];
  fixture.cursors = [{ sender: "_all", last_internal_date: 1 }, { sender: "_orders", last_internal_date: 2 }];
  fixture.claim.mockResolvedValue(fixture.finish);
  fixture.runBank.mockImplementation(() => {
    fixture.steps.push("bank");
    return new Response('{"status":"done","new_txns":1,"errors":[]}\n');
  });
  fixture.runOrders.mockImplementation(() => {
    fixture.steps.push("orders");
    return new Response('{"status":"done","new_orders":0,"errors":[]}\n');
  });
});

it("shares one Gmail connection and completes bank before orders", async () => {
  expect(await refreshIfDue(db, "fixture")).toBe("succeeded");
  expect(fixture.runBank).toHaveBeenCalledWith(db, "fixture", { incrementalOnly: true, mailSource: fixture.mail });
  expect(fixture.runOrders).toHaveBeenCalledWith(db, "fixture", { incrementalOnly: true, mailSource: fixture.mail });
  expect(fixture.steps).toEqual(["bank", "orders"]);
  expect(fixture.mail.close).toHaveBeenCalledOnce();
  expect(fixture.finish).toHaveBeenCalledWith({ changed: true, error: null });
});

it("does not start either pass when the order cursor disappears", async () => {
  fixture.cursors.pop();
  expect(await refreshIfDue(db, "fixture")).toBe("failed");
  expect(fixture.runBank).not.toHaveBeenCalled();
  expect(fixture.finish).toHaveBeenCalledWith({ changed: false, error: expect.any(String) });
});

it("records a failed order pass and keeps notice of transaction changes that already landed", async () => {
  fixture.runOrders.mockResolvedValue(new Response('{"status":"error","message":"Fixture failure"}\n'));
  expect(await refreshIfDue(db, "fixture")).toBe("failed");
  expect(fixture.finish).toHaveBeenCalledWith({ changed: true, error: expect.any(String) });
});

it("does no Gmail work when another process owns the lease", async () => {
  fixture.claim.mockResolvedValue(null);
  expect(await refreshIfDue(db, "fixture")).toBe("idle");
  expect(fixture.runBank).not.toHaveBeenCalled();
  expect(fixture.finish).not.toHaveBeenCalled();
});
