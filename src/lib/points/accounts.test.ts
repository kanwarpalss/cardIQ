import { describe, expect, it } from "vitest";
import type { LoyaltyRow } from "@/lib/perks";
import type { ExpiringItem } from "@/lib/redemptions";
import {
  accountGroups, accountSave, accountSource, cardSource, cashbackNote, EMPTY_ACCOUNT, emailCheckText, emailState, expiryText, formOf,
  monthMissing, needsYou, parseBalance, pickedBalance, shortDay,
} from "./accounts";
import type { PointsCard } from "./wallet";

// Made-up accounts, endings and balances throughout.
const NOW = new Date("2026-12-28T06:00:00Z");
const account = (over: Partial<LoyaltyRow> = {}): LoyaltyRow => ({
  id: "k", program_name: "KrisFlyer", program_type: "airline", member_id: "123", tier: "Silver", tier_expires_on: null, points_balance: 60000,
  points_expire_on: "2027-05-31", linked_card: null, notes: null, updated_at: "2026-12-01T00:00:00Z", source: "parsed", ...over,
});
const card = (over: Partial<PointsCard> = {}): PointsCard => ({
  id: "m", product_key: "axis_magnus_burgundy", last4: "1111", name: "Magnus", owner: null, unit: "EDGE", balance: 5000, as_of: "2026-12-15", expires_on: null, spec: undefined, ...over,
});

describe("how accounts are listed", () => {
  it("puts a known programme under its own kind, whatever was picked when it was added", () => {
    const groups = accountGroups([account({ id: "h", program_name: "Marriott Bonvoy", program_type: "airline" }), account(), account({ id: "x", program_name: "Local Miles Club", program_type: "other" })]);
    expect(groups.map((g) => [g.kind, g.accounts.map((a) => a.row.id)])).toEqual([["airline", ["k"]], ["hotel", ["h"]], ["other", ["x"]]]);
  });
  it("says where each balance really comes from", () => {
    expect([accountSource("krisflyer"), accountSource("jal"), accountSource(null)]).toEqual(["Email", "You type it", "You type it"]);
    expect(accountSource("krisflyer", "Asha")).toBe("You type it"); // the mailbox is his
    expect(cardSource(card())).toBe("Email, statement");
    expect(cardSource(card({ owner: "Papa" }))).toBe("Monthly statement");
    expect(cardSource(card({ product_key: "hdfc_infinia" }))).toBe("Monthly statement");
    expect(cardSource(card({ product_key: "hsbc_premier" }))).toBe("You type it");
    expect(cardSource(card({ product_key: "hsbc_travelone" }))).toBe("Emailed statement");
    expect(cardSource(card({ product_key: "icici_emeralde_private_metal" }))).toBe("You + statements");
  });
});

describe("a typed balance", () => {
  it.each([["1,23,456", 123456], [" 1 200 ", 1200], ["0", 0], ["", null], ["  ", null]])("%j is %s", (typed, value) => expect(parseBalance(typed)).toEqual({ ok: true, value }));
  it.each(["12.5", "-5", "1e5", "abc", "12k", "९९", "0x10", "99999999999999999999"])("%j is refused", (typed) => expect(parseBalance(typed).ok).toBe(false));
});

describe("what an edit saves", () => {
  const save = (change: object, before: LoyaltyRow | null = account()) => {
    const r = accountSave({ ...(before ? formOf(before) : EMPTY_ACCOUNT), ...change }, before, NOW);
    if (!r.ok) throw new Error(r.error);
    return r.value;
  };
  it("dates a new balance today and marks it as his, so an older email can't undo it", () => {
    expect(save({ balance: "61,000" })).toMatchObject({ points_balance: 61000, updated_at: NOW.toISOString(), source: "manual" });
  });
  it("a typed expiry or status counts as his too, because emails report those as well", () => {
    expect(save({ points_expire_on: "2027-06-30" }).source).toBe("manual");
    expect(save({ tier: "Gold" }).source).toBe("manual");
  });
  it("fixing a membership number or note never makes an old balance look fresh", () => {
    const row = save({ member_id: "456", notes: "Name as on passport" });
    expect(row).toMatchObject({ member_id: "456", points_balance: 60000, updated_at: "2026-12-01T00:00:00Z" });
    expect("source" in row).toBe(false);
  });
  it("clearing the balance saves unknown, not zero", () => {
    expect(save({ balance: "" }).points_balance).toBeNull();
    expect(save({ balance: "0" }).points_balance).toBe(0);
  });
  it("remembers the day a typed expiry was right, and leaves an untouched one alone", () => {
    expect(save({ points_expire_on: "2027-06-30" })).toMatchObject({ expiry_as_of: "2026-12-28", expiry_worked_out: false });
    expect(save({ points_expire_on: "" })).toMatchObject({ points_expire_on: null, expiry_as_of: null });
    expect(save({ balance: "61,000" })).not.toHaveProperty("expiry_as_of");
    expect(save({ balance: "61,000" })).not.toHaveProperty("expiry_worked_out");
  });
  it("saves whose account it is, and his own as nobody else's", () => {
    expect(save({ owner: "Asha" }).owner).toBe("Asha");
    expect(save({}).owner).toBeNull();
    expect(save({ owner: "" }, account({ owner: "Asha" })).owner).toBeNull();
  });
  it("a new account needs only its programme", () => {
    expect(save({ program_name: "JAL Mileage Bank" }, null)).toMatchObject({ program_name: "JAL Mileage Bank", points_balance: null, source: "manual" });
    expect(accountSave(EMPTY_ACCOUNT, null, NOW)).toEqual({ ok: false, error: "Choose a programme." });
  });
  it("refuses a day that doesn't exist", () => {
    expect(accountSave({ ...formOf(account()), points_expire_on: "2027-02-29" }, account(), NOW).ok).toBe(false);
  });
});

describe("needs you", () => {
  const item = (over: Partial<ExpiringItem>): ExpiringItem => ({
    id: "miles:k", kind: "miles", label: "KrisFlyer", detail: null, expires_on: "2027-01-10", days: 13, amount: 60000, unit: "miles", ...over,
  });
  const list = (opts: Partial<Parameters<typeof needsYou>[0]>) => needsYou({ expiring: [], loyalty: [account()], cards: [card()], next: {}, statements: [], ...opts });

  it("says how many expire only when the email said how many", () => {
    expect(list({ expiring: [item({})], next: { krisflyer: { on: "2027-01-10", amount: 2300 } } })[0]).toMatchObject({ action: "account", target: "account:k", text: "2,300 miles expire on 10 Jan 2027." });
    // The saved date may cover part of the balance, so the full 60,000 is never claimed.
    const [unsure] = list({ expiring: [item({})] });
    expect(unsure.text).toBe("Some or all of your miles may expire on 10 Jan 2027.");
  });
  it("never quotes his own email's figure for a family member's account", () => {
    const [need] = list({ expiring: [item({ label: "Asha’s KrisFlyer" })], loyalty: [account({ owner: "Asha" })], next: { krisflyer: { on: "2027-01-10", amount: 2300 } } });
    expect(need).toMatchObject({ who: "Asha’s KrisFlyer", text: "Some or all of the miles may expire on 10 Jan 2027." });
  });
  it("reads right on the day, the day before and after it has passed", () => {
    expect(list({ expiring: [item({ days: 0 })] })[0].text).toBe("Some or all of your miles may expire today.");
    expect(list({ expiring: [item({ days: 1 })] })[0].text).toBe("Some or all of your miles may expire tomorrow.");
    expect(list({ expiring: [item({ days: -3, expires_on: "2026-12-25" })] })[0].text).toBe("Some or all of your miles may have expired on 25 Dec 2026.");
  });
  it("opens the right thing for a card balance and a certificate", () => {
    const needs = list({ expiring: [item({ id: "points:r1", kind: "points", label: "Magnus", unit: "points" }), item({ id: "voucher:v1", kind: "voucher", label: "Example Hotel", detail: "1 free night", unit: null })] });
    expect(needs[1]).toMatchObject({ action: "voucher", target: "v1", text: "1 free night expires on 10 Jan 2027." });
  });
  it("offers to unlock a newer statement, and stops once the balance is that new", () => {
    const statements = [{ card_id: "m", closed_on: "2026-12-27" }];
    expect(list({ statements })[0]).toMatchObject({ who: "Magnus", action: "unlock", text: "has a newer statement, to 27 Dec 2026.", locked: "It’s locked, so it needs its password." });
    expect(list({ statements, cards: [card({ as_of: "2026-12-27" })] })).toEqual([]);
    expect(list({ statements, cards: [card({ as_of: null, balance: null })] })).toHaveLength(1);
    expect(list({ statements: [{ card_id: "gone", closed_on: "2026-12-27" }] })).toEqual([]);
  });
  it("counts the months one password will read, and never calls a first statement newer", () => {
    const emeralde = card({ id: "e", product_key: "icici_emeralde_private_metal", name: "Emeralde" });
    expect(list({ cards: [emeralde], statements: [{ card_id: "e", closed_on: "2027-02-18", count: 2 }] })[0]).toMatchObject({ text: "has 2 newer statements, to 18 Feb 2027.", locked: "They’re locked, so they need their password." });
    expect(list({ cards: [card({ balance: null, as_of: null })], statements: [{ card_id: "m", closed_on: "2026-12-27" }] })[0].text).toBe("has a statement, to 27 Dec 2026.");
  });
  it("asks once for the balance that monthly points add to, and only for such a card", () => {
    const emeralde = card({ id: "e", product_key: "icici_emeralde_private_metal", name: "Emeralde", balance: null, as_of: null });
    expect(list({ cards: [emeralde, card({ id: "h", product_key: "hsbc_premier", balance: null, as_of: null })] })).toEqual([
      { id: "start:e", who: "Emeralde", action: "balance", target: "card:e", text: "needs its balance typed once, from the bank’s app. After that, each statement adds what you earned." }]);
    expect(list({ cards: [{ ...emeralde, balance: 0, as_of: "2026-12-27" }] })).toEqual([]);
  });
});

describe("a figure tapped in an opened statement", () => {
  const month = (closed_on: string) => ({ closed_on, lines: [] });
  const base = { balance: 120000, as_of: "2026-10-05" };
  it("is the balance itself, dated by the statement", () => {
    expect(pickedBalance({ pick: "balance", base: null, statements: [month("2026-10-22")] }, [43100])).toEqual({ ok: true, value: { balance: 43100, as_of: "2026-10-22", notes: "From the statement you unlocked" } });
  });
  it("or the month's points, added to the saved balance and marked as worked out", () => {
    const answer = { pick: "earned" as const, base, statements: [month("2026-10-18"), month("2026-11-18")] };
    expect(pickedBalance(answer, [3000, 200])).toEqual({ ok: true, value: { balance: 123200, as_of: "2026-11-18", notes: "About: 1,20,000 on 5 Oct 2026, plus 3,200 from statements since" } });
    expect(pickedBalance(answer, [0, -450])).toMatchObject({ ok: true, value: { balance: 119550 } });
  });
  it("notices a month with no statement email, before the first or between two", () => {
    const missing = (as_of: string, ...closes: string[]) => monthMissing({ pick: "earned", base: { balance: 1, as_of }, statements: closes.map(month) });
    expect(missing("2026-09-18", "2026-11-18", "2026-12-18")).toBe(true);
    expect(missing("2026-10-10", "2026-11-18")).toBe(true); // typed before the missing 18 October one
    expect(missing("2026-10-05", "2026-10-18", "2026-12-18")).toBe(true);
    expect(missing("2026-10-20", "2026-11-18", "2026-12-18")).toBe(false);
    expect(missing("2026-10-18", "2026-11-18")).toBe(false);
    expect(missing("2026-10-17", "2026-11-18")).toBe(false); // a closing day that moved by one
    expect(missing("2027-02-28", "2027-03-31")).toBe(false);
    expect(missing("2026-12-18", "2027-01-18")).toBe(false);
    expect(monthMissing({ pick: "balance", base: null, statements: [month("2026-10-22")] })).toBe(false);
  });
  it("never saves with a month missing, nothing to add to, or a balance below zero", () => {
    expect(pickedBalance({ pick: "earned", base, statements: [month("2026-10-18"), month("2026-11-18")] }, [3000]).ok).toBe(false);
    expect(pickedBalance({ pick: "earned", base: null, statements: [month("2026-10-18")] }, [3000]).ok).toBe(false);
    expect(pickedBalance({ pick: "earned", base: { ...base, balance: 100 }, statements: [month("2026-10-18")] }, [-101]).ok).toBe(false);
    expect(pickedBalance({ pick: "balance", base: null, statements: [] }, []).ok).toBe(false);
  });
});

describe("the email check in words", () => {
  it.each([
    [{ read: 0, updated: 0, unreadable: 0, left: 0 }, "No new points emails."],
    [{ read: 1, updated: 1, unreadable: 0, left: 0 }, "Read 1 new email. 1 balance updated."],
    [{ read: 6, updated: 2, unreadable: 0, left: 0 }, "Read 6 new emails. 2 balances updated."],
    [{ read: 3, updated: 0, unreadable: 0, left: 0 }, "Read 3 new emails. Your balances were already up to date."],
    [{ read: 30, updated: 1, unreadable: 2, left: 4 }, "Read 30 new emails. 1 balance updated. 2 couldn’t be read. 4 more are waiting, so check again."],
  ])("%o", (result, text) => expect(emailCheckText(result)).toBe(text));

  const report = { finished_at: "2026-12-28T03:00:00Z", last_success_at: "2026-12-20T03:00:00Z", errors: [] as string[] };
  it("isn't alarmed by a programme's rules page failing", () => {
    expect(emailState({ ...report, errors: ["JAL: official rule source is not configured"] }, NOW)).toEqual({ at: report.finished_at, problem: null });
  });
  it("says so when the mailbox failed, and dates it from the last time it worked", () => {
    expect(emailState({ ...report, errors: ["Mailbox: login refused"] }, NOW)).toEqual({ at: report.last_success_at, problem: "The daily check couldn’t open your mailbox." });
  });
  it("notices a check that stopped running", () => {
    expect(emailState({ ...report, finished_at: "2026-12-26T03:00:00Z" }, NOW).problem).toMatch(/hasn’t run lately/);
    expect(emailState({ ...report, finished_at: null }, NOW).problem).toMatch(/hasn’t run lately/);
  });
});

describe("dates and notes", () => {
  it("shows how many expire only for a date still ahead, and flags the next 30 days", () => {
    expect(expiryText({ on: "2027-05-31", amount: 2300 }, NOW)).toEqual({ text: "2,300 on 31 May 2027", alone: "Expires 2,300 on 31 May 2027", urgent: false });
    expect(expiryText({ on: "2026-12-28", amount: null }, NOW)).toEqual({ text: "Today, 28 Dec 2026", alone: "Expires today, 28 Dec 2026", urgent: true });
    expect(expiryText({ on: "2027-01-10", amount: null }, NOW).alone).toBe("Expires 10 Jan 2027");
    expect(expiryText({ on: "2028-08-31", amount: null, about: true }, NOW)).toEqual({ text: "About 31 Aug 2028", alone: "Expires about 31 Aug 2028", urgent: false });
    expect(expiryText({ on: "2026-12-01", amount: 5 }, NOW)).toEqual({ text: "Expired 1 Dec 2026", alone: "Expired 1 Dec 2026", urgent: true });
  });
  it("adds the year only when it isn't this one", () => {
    expect([shortDay("2026-12-15", NOW), shortDay("2025-10-15", NOW)]).toEqual(["15 Dec", "15 Oct 2025"]);
  });
  it("explains the cards that aren't listed", () => {
    expect([cashbackNote([]), cashbackNote(["Swiggy"]), cashbackNote(["Swiggy", "Ace"])]).toEqual([null,
      "Swiggy pays cashback, so there are no points to move.", "Swiggy and Ace pay cashback, so there are no points to move."]);
  });
});
