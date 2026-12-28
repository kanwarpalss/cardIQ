import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NormalizedMessage } from "../gmail/mail-source";
import { checkRewardEmail, recentRewardQuery } from "./check-email";
import { READER_VERSION } from "./sync";
import { emptyRewardsState } from "./types";

// Real wording, made-up numbers.
const NOW = new Date("2026-12-28T06:00:00Z");
const at = (day: number) => Date.parse(`2026-12-${day}T06:00:00Z`);
const hilton = (id: string, points: string, day: number): NormalizedMessage => ({
  id, internalDate: at(day), subject: "Your monthly statement", from: "Hilton Honors <noreply@h5.hilton.com>", dateHeader: null,
  textBody: `Silver Member #1234567890 ( # )${points} Points`, htmlBody: "", snippet: "", attachments: [] });
const promo = (id: string, day: number): NormalizedMessage => ({ ...hilton(id, "1", day), textBody: "Stay twice and earn a bonus." });

function mailbox(mails: NormalizedMessage[]) {
  const fetched: string[] = [];
  return { fetched, source: {
    searchHeaders: async () => mails.map((m) => ({ id: m.id, from: m.from, subject: m.subject, date: new Date(m.internalDate).toISOString(), receivedAt: null, files: [] })),
    fetchMessage: async (id: string) => { fetched.push(id); return mails.find((m) => m.id === id)!; },
  } as unknown as Parameters<typeof checkRewardEmail>[1] };
}

function database(loyalty: Record<string, unknown>[] = []) {
  const writes: { table: string; action: string; row: Record<string, unknown> }[] = [];
  const sb = { from: (table: string) => {
    let result: { data: unknown; error: null } = { data: table === "loyalty_accounts" ? loyalty : [], error: null };
    const change = (action: string) => (row: Record<string, unknown>) => { writes.push({ table, action, row }); result = { data: { id: "new", ...row }, error: null }; return query; };
    const query: Record<string, unknown> = { insert: change("insert"), update: change("update"), then: (done: (v: unknown) => void) => done(result) };
    for (const step of ["select", "eq", "order", "range", "single"]) query[step] = () => query;
    return query;
  } } as unknown as SupabaseClient;
  return { sb, writes };
}
const account = { id: "h", program_name: "Hilton Honors", program_type: "hotel", member_id: null, tier: null, tier_expires_on: null, points_balance: 40000, points_expire_on: null,
  linked_card: null, notes: null, updated_at: "2026-12-01T00:00:00Z", source: "parsed" };

beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => vi.restoreAllMocks());

describe("Check email now", () => {
  it("reads what the daily job hasn't, and saves the newest balance once", async () => {
    const state = emptyRewardsState("user-1");
    state.processed.seen = { outcome: "read", version: READER_VERSION, attempted_at: NOW.toISOString() };
    const { source, fetched } = mailbox([hilton("seen", "39,000", 20), hilton("older", "40,500", 22), hilton("newer", "41,000", 26), promo("offer", 27)]);
    const { sb, writes } = database([account]);
    expect(await checkRewardEmail(sb, source, state, NOW)).toEqual({ read: 3, updated: 1, unreadable: 0, left: 0 });
    expect(fetched).toEqual(["offer", "newer", "older"]);
    expect(writes).toEqual([{ table: "loyalty_accounts", action: "update", row: expect.objectContaining({ points_balance: 41000 }) }]);
  });
  it("leaves the daily job's own record alone, so it still reads these", async () => {
    const state = emptyRewardsState("user-1");
    const before = structuredClone(state);
    await checkRewardEmail(database([account]).sb, mailbox([hilton("a", "41,000", 26)]).source, state, NOW);
    expect(state).toEqual(before);
  });
  it("never replaces a newer balance he typed", async () => {
    const { sb, writes } = database([{ ...account, points_balance: 45000, updated_at: "2026-12-27T00:00:00Z", source: "manual" }]);
    expect((await checkRewardEmail(sb, mailbox([hilton("a", "41,000", 26)]).source, emptyRewardsState("user-1"), NOW)).updated).toBe(0);
    expect(writes).toEqual([]);
  });
  it("tries an email again that failed before, and counts one it can't read", async () => {
    const state = emptyRewardsState("user-1");
    state.processed.a = { outcome: "error", version: READER_VERSION, attempted_at: NOW.toISOString() };
    const broken = { ...hilton("b", "1", 25), internalDate: NaN };
    expect(await checkRewardEmail(database([account]).sb, mailbox([hilton("a", "41,000", 26), broken].map((m) => ({ ...m, internalDate: m.internalDate || at(25) }))).source, state, NOW))
      .toMatchObject({ read: 2 });
    const { source } = mailbox([hilton("c", "41,000", 26)]);
    const bad = { ...source, fetchMessage: async () => ({ ...hilton("c", "41,000", 26), internalDate: NaN }) };
    expect(await checkRewardEmail(database([account]).sb, bad, emptyRewardsState("user-1"), NOW)).toEqual({ read: 1, updated: 0, unreadable: 1, left: 0 });
  });
  it("opens thirty at most and says how many are left", async () => {
    const { source } = mailbox(Array.from({ length: 34 }, (_, i) => promo(`p${i}`, 27)));
    expect(await checkRewardEmail(database().sb, source, emptyRewardsState("user-1"), NOW)).toEqual({ read: 30, updated: 0, unreadable: 0, left: 4 });
  });
  it("searches only programme senders, three weeks back, and skips spam", () => {
    const q = recentRewardQuery(NOW);
    expect(q).toContain(`after:${Date.parse("2026-12-07T06:00:00Z") / 1000}`);
    expect(q).toContain("-in:spam -in:trash");
    expect(q).toContain("from:hilton.com");
  });
});
