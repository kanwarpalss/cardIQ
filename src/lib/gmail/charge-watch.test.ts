import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildReport, failureReport, runChargeWatch, windowFor, type WatchCandidate, type WatchResult } from "./charge-watch";
import { MAILBOX_WINDOW_DAYS, MAX_MAILBOX_FETCH, runMailboxWatch } from "./mailbox-watch";
import type { MailSource } from "./mail-source";

const now = new Date("2026-12-25T06:00:00Z");
const candidate = (over: Partial<WatchCandidate>): WatchCandidate => ({
  key: "mail:a", kind: "unparsed", date: "2026-12-20", sender: "x@hdfcbank.bank.in", subject: "Confirm", matched_last4: "7402", snippet: "", ...over,
});
const result = (candidates: WatchCandidate[], windowDays = 21): WatchResult => ({ scanned: 10, mailboxChecked: 3, windowDays, lastSync: null, candidates });

describe("a watch that was down looks back over the whole gap", () => {
  it("uses the normal window when yesterday's run was good", () => {
    expect(windowFor("2026-12-24T06:00:00Z", now.getTime())).toBe(MAILBOX_WINDOW_DAYS);
  });
  it("widens past an eight-week gap instead of skipping those weeks", () => {
    expect(windowFor("2026-10-31T06:00:00Z", now.getTime())).toBeGreaterThanOrEqual(55);
  });
  it.each([null, undefined, "", "not a date", "2027-01-01T00:00:00Z"])("falls back to the normal window for %s", (v) => {
    expect(windowFor(v, now.getTime())).toBe(MAILBOX_WINDOW_DAYS);
  });
  it("searches the asked window and raises the fetch cap with it", async () => {
    const ids = Array.from({ length: 88 }, (_, i) => String(i));
    const source = { search: vi.fn(async () => ids), close: vi.fn(async () => {}), fetchMessage: vi.fn(async (id: string) => ({ id, from: "a@b", subject: "", textBody: "", internalDate: 1, dateHeader: null, htmlBody: "", snippet: "", attachments: [] })) } as unknown as MailSource;
    const wide = await runMailboxWatch(source, new Set(["7402"]), ["hdfcbank.bank.in"], 62);
    expect(vi.mocked(source.search).mock.calls[0][0]).toContain("newer_than:62d");
    expect(wide).toMatchObject({ checked: 88, error: null });
    const normal = await runMailboxWatch(source, new Set(["7402"]), ["hdfcbank.bank.in"]);
    expect(normal.checked).toBe(MAX_MAILBOX_FETCH);
    expect(normal.error).toContain("88 messages matched");
  });
});

describe("the report never turns a broken check into an all-clear", () => {
  it("is not ok when any part failed, and keeps the older last_good", () => {
    const r = buildReport(result([candidate({ kind: "check_failed", key: "failed:mailbox", subject: "mailbox", snippet: "login refused" })]), "2026-12-20T00:00:00Z", now);
    expect(r).toMatchObject({ ok: false, last_good: "2026-12-20T00:00:00Z", items: [] });
    expect(r.summary).toContain("login refused");
  });
  it("marks a run that threw as not ok, with the reason", () => {
    expect(failureReport("no network", null, now)).toMatchObject({ ok: false, last_good: null, summary: "Did not run: no network" });
  });
  it("refuses to report on zero cards, which could never match anything", async () => {
    const row = { data: { user_id: "u" }, error: null };
    const sb = { from: (t: string) => t === "user_settings"
      ? { select: () => ({ limit: () => ({ single: async () => row }) }) }
      : { select: () => ({ eq: async () => ({ data: [], error: null }) }) } } as unknown as SupabaseClient;
    await expect(runChargeWatch(sb)).rejects.toThrow("none on file");
  });
});

describe("what reaches KP", () => {
  it("lists recent findings in plain words and drops the old, reviewed mail", () => {
    const r = buildReport(result([candidate({}), candidate({ key: "mail:old", date: "2026-06-01" }), candidate({ key: "mail:undated", date: null })]), null, now);
    expect(r.items.map((i) => i.key)).toEqual(["mail:a", "mail:undated"]);
    expect(r.items[0].text).toContain("card 7402 never became a charge");
    expect(r).toMatchObject({ ok: true, last_good: now.toISOString() });
  });
  it("puts every waiting statement in one line, and asks again when a new month's arrives", () => {
    const waiting = [candidate({ key: "statement:a", kind: "statement_ready", subject: "HDFC ••02", date: "2026-11-16" }), candidate({ key: "statement:b", kind: "statement_ready", subject: "AU CheQ", date: "2026-12-04" })];
    const r = buildReport(result(waiting), null, now);
    expect(r.items).toHaveLength(1);
    expect(r.items[0].key).toBe("statements:2026-12");
    expect(r.items[0].text).toMatch(/^2 card statements are unchecked.*Run “npm run statements”.*Waiting: HDFC ••02, AU CheQ\.$/);
    // KP's list cuts a line at 300 characters, and two months of every card must still fit.
    const all = ["IndusInd ••0001", "HDFC ••02", "HDFC ••03", "Axis ••04", "Axis ••05", "ICICI ••0006", "AU CheQ"].flatMap((subject) => ["2026-11-16", "2026-12-16"].map((date) => candidate({ key: `statement:${subject}${date}`, kind: "statement_ready", subject, date })));
    expect(buildReport(result(all), null, now).items[0].text.length).toBeLessThanOrEqual(300);
    expect(buildReport(result([waiting[0]]), null, now).items[0]).toMatchObject({ key: "statements:2026-11", text: expect.stringContaining("1 card statement is unchecked") });
    expect(buildReport(result([]), null, now).items).toEqual([]);
  });
  it("keeps every other kind whatever its date", () => {
    const kinds = ["unlisted_sender", "quiet_card", "no_card"] as const;
    const r = buildReport(result(kinds.map((kind) => candidate({ kind, key: kind, date: "2025-01-01" }))), null, now);
    expect(r.items.map((i) => i.key)).toEqual([...kinds]);
  });
});
