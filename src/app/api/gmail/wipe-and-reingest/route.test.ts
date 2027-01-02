// A wipe deletes the rows statements added. Unless it also forgets which statements were
// checked, those statements never ask for a password again and their rows never come back.
import { beforeEach, expect, it, vi } from "vitest";

const UID = "00000000-0000-4000-8000-000000000001";
const world = vi.hoisted(() => ({ log: [] as string[], storageDown: false, busy: false }));
vi.mock("@/lib/gmail/manual-sync", () => ({ interactiveSyncLease: async () => world.busy
  ? Response.json({ error: "Gmail is already syncing." }, { status: 409 })
  : async () => { world.log.push("released"); } }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: UID } } }) },
  from: (table: string) => {
    const q = {
      select: () => q, delete: () => { world.log.push(`wipe ${table}`); return q; }, eq: () => q,
      single: async () => ({ data: { google_refresh_token_encrypted: "x" } }),
      then: (done: (v: unknown) => void) => done({ data: [], count: 0, error: null }),
    };
    return q;
  },
}) }));
vi.mock("@/lib/rewards/runtime", () => ({ rewardsAdminClient: () => ({ storage: { from: () => ({
  remove: async (paths: string[]) => { world.log.push(`forget ${paths.join()}`); return { error: world.storageDown ? { message: "storage is down" } : null }; },
}) } }) }));
vi.mock("@/lib/crypto", () => ({ decrypt: () => "token" }));
vi.mock("@/lib/gmail/client", () => ({ createGmailApi: () => ({ users: { messages: { list: async () => ({ data: {} }) } } }) }));
vi.mock("@/lib/excluded-messages", () => ({ loadExcludedMessageIds: async () => new Set() }));
vi.mock("@/lib/category-taxonomy-store", () => ({ loadCategoryAliases: async () => ({}) }));
import { POST } from "./route";

const wipe = async () => (await POST(new Request("http://localhost", { method: "POST", body: JSON.stringify({ confirm: "WIPE-AND-REINGEST" }) }))).text();
beforeEach(() => {
  Object.assign(world, { log: [], storageDown: false, busy: false });
  vi.stubEnv("GOOGLE_CLIENT_ID", "x");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "x");
});

it("forgets which statements were checked before deleting anything", async () => {
  await wipe();
  expect(world.log[0]).toBe(`forget ${UID}/statement-checks.json`);
  expect(world.log).toContain("wipe transactions");
  expect(world.log.at(-1)).toBe("released");
});
it("deletes nothing when it can't forget them", async () => {
  world.storageDown = true;
  expect(await wipe()).toContain("storage is down");
  expect(world.log.filter((l) => l.startsWith("wipe"))).toEqual([]);
  expect(world.log.at(-1)).toBe("released");
});
it("changes nothing when the Mini already owns the Gmail sync", async () => {
  world.busy = true;
  expect(await wipe()).toContain("Gmail is already syncing");
  expect(world.log).toEqual([]);
});
