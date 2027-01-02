// Breaks each source in turn: a check that couldn't look must never read as "all clear".
// Every name, card ending and amount is made up.
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const UID = "00000000-0000-4000-8000-000000000001";
const world = vi.hoisted(() => ({
  tables: {} as Record<string, { rows: unknown[]; error: string | null }>,
  mails: [] as { id: string; from: string; subject: string; receivedAt: string; body: string }[],
  mailbox: "ok" as "ok" | "none" | "down",
  statements: [] as { id: string; from: string; subject: string; sentAt: string; files: string[] }[] | null,
  checks: {} as Record<string, unknown> | null,
  saved: [] as [string, string][],
}));

vi.mock("../private-details", () => ({ reissuedCards: () => [["7301", "7399"]] }));
vi.mock("../rewards/mail-cache", () => ({ cachedRewardMail: async (_u: string, id: string, fetchIt: () => Promise<unknown>) => { void id; return fetchIt(); } }));
vi.mock("../gmail/mailbox", () => ({
  mailboxOf: async () => world.mailbox === "none" ? null : { user: "u", pass: "p", open: () => ({
    searchHeaders: async () => { if (world.mailbox === "down") throw new Error("login refused"); return world.mails.map(({ id, from, subject, receivedAt }) => ({ id, from, subject, receivedAt, date: receivedAt, files: [] })); },
    fetchMessage: async (id: string) => ({ textBody: world.mails.find((m) => m.id === id)!.body, htmlBody: "" }),
    close: async () => {},
  }) },
}));
vi.mock("../statements/statement-mail", () => ({ cardStatementMails: async () => { if (!world.statements) throw new Error("timed out"); return world.statements; } }));
vi.mock("../statements/checks", async (original) => ({ ...await original<typeof import("../statements/checks")>(), loadStatementChecks: async () => { if (!world.checks) throw new Error("damaged"); return { version: 1, user_id: UID, checks: world.checks }; } }));

import { controlsReport, missingStatements, runControls, saveControls } from "./run";

const now = new Date("2027-01-02T06:00:00Z");
const sb = {
  from: (table: string) => {
    const t = world.tables[table] ?? { rows: [], error: null };
    const error = t.error ? { message: t.error } : null;
    const q: Record<string, unknown> = {};
    for (const k of ["select", "eq", "not", "gte", "in", "order", "limit", "like"]) q[k] = () => q;
    q.range = async (from: number, to: number) => ({ data: error ? null : t.rows.slice(from, to + 1), count: t.rows.length, error });
    q.single = async () => ({ data: t.rows[0] ?? null, error });
    q.then = (done: (v: unknown) => void) => done({ data: error ? null : t.rows, error });
    return q;
  },
  storage: { from: () => ({ upload: async (path: string, body: string) => { world.saved.push([path, body]); return { error: null }; } }) },
} as unknown as SupabaseClient;

const charge = (o = {}) => ({ id: "t1", card_last4: "7301", txn_at: "2026-11-10T06:00:00Z", txn_type: "debit", merchant: "Book Shop", amount_inr: "900.00", original_currency: "INR", original_amount: "900.00", gmail_message_id: "a1", statement_amount_inr: null, statement_txn_on: null, ...o });
const axisStatement = { id: "s1", from: "cc.statements@axis.bank.in", subject: "Axis Bank Credit Card Statement ending XX01", sentAt: "2026-12-19T06:00:00Z", files: ["a.pdf"] };
const bill = { id: "b1", from: "CRED protect@cred.club", subject: "Important : New bill for your Axis Bank card XXXX-7301 is here", receivedAt: "2026-12-19T06:00:00Z",
  body: "your credit card bill for December has been generated Axis Bank •••• 7301 bill summary total amount due ₹1,000.00 minimum due ₹100.00 due date January 05, 2027 bill generated on Dec 17, 2026" };

beforeEach(() => Object.assign(world, {
  tables: { user_settings: { rows: [{ user_id: UID }], error: null }, cards: { rows: [{ last4: "7301", product_key: "axis_magnus_burgundy", nickname: null }], error: null }, transactions: { rows: [charge()], error: null } },
  mails: [], mailbox: "ok", statements: [axisStatement], checks: { s1: { gmail_id: "s1", received_on: "2026-12-19", cards: ["7301"], concerns: [] } }, saved: [],
}));
const report = async () => controlsReport(await runControls(sb, now), "2026-12-30T00:00:00Z", now);

describe("a clean day", () => {
  it("says what it looked at and raises nothing", async () => {
    expect(await report()).toMatchObject({ ok: true, items: [], last_good: now.toISOString(), summary: "Checked 1 charges, 0 bills and 1 statements from the last 75 days: nothing to raise." });
  });
});

describe("a check that couldn't look is never all clear", () => {
  const broken: [string, () => void, string][] = [
    ["the ledger can't be read", () => { world.tables.transactions = { rows: [], error: "no connection" }; }, "charges: no connection"],
    ["the ledger comes back empty", () => { world.tables.transactions = { rows: [], error: null }; }, "charges: none found"],
    ["orders can't be read", () => { world.tables.orders = { rows: [], error: "denied" }; }, "refund emails: denied"],
    ["points can't be read", () => { world.tables.reward_balances = { rows: [], error: "denied" }; }, "points balances: denied"],
    ["Gmail isn't connected", () => { world.mailbox = "none"; }, "mailbox: Gmail isn't connected"],
    ["Gmail refuses", () => { world.mailbox = "down"; }, "bill and points emails: login refused"],
    ["a bill email changed its layout", () => { world.mails = [{ ...bill, body: "Your bill is ready in the app" }]; }, "1 couldn't be read"],
    ["statement emails can't be listed", () => { world.statements = null; }, "statement emails: timed out"],
    ["the record of checked statements is damaged", () => { world.checks = null; }, "checked statements: damaged"],
  ];
  it.each(broken)("when %s", async (_name, smash, why) => {
    smash();
    const r = await report();
    expect(r).toMatchObject({ ok: false, last_good: "2026-12-30T00:00:00Z" });
    expect(r.summary).toContain(why);
  });
  it("still raises what the working parts found", async () => {
    world.mails = [bill];
    world.statements = null;
    const r = await report();
    expect(r.ok).toBe(false);
    expect(r.items[0].text).toContain("is due on 5 Jan");
  });
  it("stops outright with no cards, which could never match anything", async () => {
    world.tables.cards = { rows: [], error: null };
    await expect(runControls(sb, now)).rejects.toThrow("none on file");
  });
});

describe("what it raises", () => {
  it("uses the billed amount, folds a replaced number onto its card, and passes on statement concerns", async () => {
    world.tables.transactions.rows = [charge({ card_last4: "7399", statement_amount_inr: "1300.00", statement_txn_on: "2026-11-10" })];
    world.checks = { s1: { gmail_id: "s1", received_on: "2026-12-19", cards: ["7301"], concerns: [{ key: "s1:late_fee", kind: "late_fee", amount: 100, text: "Axis ••7301 charged a late-payment fee of ₹100 on 7 Dec." }] },
      old: { gmail_id: "old", received_on: "2026-06-19", cards: ["7301"], concerns: [{ key: "old:late_fee", kind: "late_fee", amount: 100, text: "ancient" }] } };
    const r = await report();
    expect(r.items.map((i) => i.key)).toEqual(["statement:s1:late_fee", "billed:t1"]);
    expect(r.items[1].text).toContain("••7301 ₹1,300");
  });
  it("only expects a refund on a card the shop named and cardIQ tracks", async () => {
    const refund = (id: string, mail: string) => ({ id, merchant_name: null, source: "amazon", total_amount: "90.00", order_at: "2026-12-10T06:00:00Z", txn_id: null, duplicate_of: null, gmail_message_id: mail });
    world.tables.orders = { rows: [refund("r1", "gc"), refund("r2", "mine"), refund("r3", "other")], error: null };
    const to = (where: string) => `Your refund is being credited as follows: ${where}: ₹90.00 If you paid`;
    world.tables.gmail_seen_messages = { rows: [{ gmail_message_id: "gc", raw_body: to("GC") }, { gmail_message_id: "mine", raw_body: to("Card [ending with 7301]") }, { gmail_message_id: "other", raw_body: to("Card [ending with 7999]") }], error: null };
    const r = await report();
    expect(r.items.map((i) => i.key)).toEqual(["refund:r2"]);
    expect(r.items[0].text).toMatch(/^Amazon said on 10 Dec that ₹90 was being refunded to .*••7301\. 23 days on, it isn't there\.$/);
  });
  it("puts every unchecked statement in one line, says where to go, and asks again when a new month's arrives", async () => {
    world.checks = {};
    const one = await report();
    expect(one.items).toEqual([{ key: "statements:2026-12", text: "1 card statement is unchecked, so missed refunds and bank fees stay hidden. In cardIQ, open Cards → Statements and type each bank's password. Waiting since 19 Dec: Axis ••01." }]);
    world.statements = Array.from({ length: 14 }, (_, i) => ({ ...axisStatement, id: `n${i}`, subject: `Axis Bank Credit Card Statement ending XX${10 + i}`, sentAt: "2026-11-19T06:00:00Z" }));
    const many = (await report()).items.at(-1)!;
    expect(many.key).toBe("statements:2026-11");
    expect(many.text).toMatch(/^14 card statements are unchecked/);
    // KP's list cuts a line at 300 characters, so what to do has to fit whatever the names.
    expect(many.text.length).toBeLessThanOrEqual(300);
  });
  it("notices a bank that stopped sending statements for a card in use", () => {
    const cards = [{ last4: "7301", product_key: "axis_magnus_burgundy", nickname: null }];
    const t = { card: "7301", type: "debit", day: "2026-11-10" } as never;
    const ask = (statements: { family: string; on: string }[], txns = [t]) => missingStatements(cards, statements, txns, "2027-01-02", (c) => `••${c}`);
    expect(ask([])[0].text).toContain("Axis hasn't emailed a statement for over 40 days, so ••7301 can't be checked");
    expect(ask([{ family: "axis", on: "2026-12-19" }])).toEqual([]);
    expect(ask([], [])).toEqual([]);
  });
  it("saves every finding privately under the owner's own folder", async () => {
    world.mails = [bill];
    const result = await runControls(sb, now);
    await saveControls(sb, result, controlsReport(result, null, now));
    expect(world.saved[0][0]).toBe(`${UID}/controls.json`);
    expect(JSON.parse(world.saved[0][1])).toMatchObject({ version: 1, user_id: UID, waiting: 0, findings: [{ rule: "bill_due" }] });
  });
});
