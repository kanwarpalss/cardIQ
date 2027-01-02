// Layouts and wording are real. Names, endings, amounts and dates are made up.
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { checkRecord, loadStatementChecks, saveStatementChecks, statementConcerns, waitingStatements, type CheckedStatement, type StatementCheck, type StatementChecks } from "./checks";
import { familyOf, feeMerchant, statementLabel, statementQuery } from "./families";
import type { StatementLine, TieOut } from "./parse";

const UID = "00000000-0000-4000-8000-000000000001";
const now = new Date("2027-01-05T06:00:00Z");
const line = (o: Partial<StatementLine> = {}): StatementLine => ({
  date: "2026-12-04", description: "BOOK SHOP", merchant: "BOOK SHOP", amount: 500, direction: "debit", kind: "purchase", foreign: null, cardLast4: "7402", page: 0, ...o,
});
const fee = (description: string, amount = 100, o: Partial<StatementLine> = {}) => line({ description, merchant: description, amount, kind: "fee", ...o });
const tie = (o: Partial<TieOut> = {}): TieOut => ({ ok: true, debits: 500, credits: 0, previous: 0, totalDue: 500, how: "exact", ...o });
const statement = (o: Partial<CheckedStatement> = {}): CheckedStatement => ({
  gmail_id: "m1", family: "hdfc", received_on: "2026-12-16", cards: ["7402"], lines: [line()], tie: tie(),
  noCard: 0, unknownCards: [], withoutAlert: [], refundsMissing: [], knownCharges: 1, added: 0, ...o,
});
const kinds = (lines: StatementLine[]) => statementConcerns("m1", lines, "HDFC ••7402").map((c) => c.kind);

describe("which bank a statement email is from", () => {
  const mail = (from: string, subject = "Your Credit Card Statement", attachments = ["a.pdf"]) => ({ from, subject, attachments });
  it.each([
    ["HDFC Bank Emailstatements.cards@hdfcbank.bank.in", "hdfc"], ["cc.statements@axis.bank.in", "axis"], ["ICICI <credit_cards@icici.bank.in>", "icici"],
    ["creditcard.estatements@indusind.com", "indusind"], ["estatements@aubank.in", "au"], ["creditcardstatement@mail.hsbc.co.in", "hsbc"],
  ])("knows %s", (from, family) => expect(familyOf(mail(from))).toBe(family));
  it("ignores other mail: a bank account, a reply, a notice with no PDF, a lookalike sender", () => {
    expect(familyOf(mail("estatement@hdfcbank.net", "Your savings account statement"))).toBeNull();
    expect(familyOf(mail("cc.statements@axis.bank.in", "Re: Credit Card Statement"))).toBeNull();
    expect(familyOf(mail("cc.statements@axis.bank.in", "Credit Card Statement", ["logo.png"]))).toBeNull();
    expect(familyOf(mail("cc.statements@axis.bank.in.example.com.evil", "Statement"))).toBeNull();
    expect(familyOf({ from: null, subject: null, attachments: [] })).toBeNull();
  });
  it("skips IndusInd's yearly summary, which repeats twelve months of charges", () => {
    const from = "creditcard.estatements@indusind.com";
    expect(familyOf(mail(from, "Your IndusInd Bank Credit Card statement for period 01-Apr-25 to 31-Mar-26"))).toBeNull();
    expect(familyOf(mail(from, "Your IndusInd Bank Credit Card statement for period 13-Nov-26 to 12-Dec-26"))).toBe("indusind");
  });
  it("only calls a forwarded copy a statement when the forwarder is known", () => {
    expect(familyOf(mail("someone@example.com"))).toBeNull();
    expect(familyOf(mail("someone@example.com"), ["someone@example.com"])).toBe("forwarded");
  });
  it("names the card the way its bank prints it", () => {
    expect(statementLabel(mail("cc.statements@axis.bank.in", "Your Axis Bank Credit Card Statement ending XX01 - December 2026"))).toBe("Axis ••01");
    expect(statementLabel(mail("emailstatements.cards@hdfcbank.net", "Credit Card Statement", ["1234XXXXXXXXXX02_15-12-2026_1.pdf"]))).toBe("HDFC ••02");
    expect(statementLabel(mail("estatements@aubank.in", "Your CheQ Credit Card Statement"))).toBe("AU CheQ");
  });
  it("keeps one fee name per bank, so the fees file themselves", () => expect(feeMerchant("hdfc")).toBe("HDFC Bank Fees"));
  it("starts the search a day early, because Gmail's day begins in California", () => expect(statementQuery("2026-11-01")).toContain("after:2026/10/31"));
});

describe("what a statement shows that KP should see", () => {
  it.each([
    ["LATE PAYMENT CHARGES", "late_fee"], ["LATE FEE", "late_fee"], ["FINANCE CHARGES", "interest"], ["INTEREST ON REVOLVING CREDIT", "interest"],
    ["ANNUAL MEMBERSHIP FEE", "annual_fee"], ["RENEWAL FEE", "annual_fee"], ["OVERLIMIT FEE", "over_limit"], ["DCC MARKUP FEE", "rupee_billing"],
  ])("spots %s", (text, kind) => expect(kinds([fee(text)])).toEqual([kind]));
  it("stays quiet about ordinary fees, GST and purchases that only sound like one", () => {
    expect(kinds([fee("FOREIGN CURRENCY FEE", 2), fee("IGST", 0.36), line({ description: "LATE NIGHT PIZZA" }), line({ description: "INTEREST BOOKS" })])).toEqual([]);
  });
  it("adds up one kind, and leaves out a fee the bank already gave back", () => {
    const c = statementConcerns("m1", [fee("LATE FEE", 100), fee("LATE FEE", 150.5)], "HDFC ••7402");
    expect(c).toHaveLength(1);
    expect(c[0].text).toContain("₹250.5");
    expect(kinds([fee("ANNUAL FEE", 1000), line({ description: "ANNUAL FEE REVERSAL", amount: 1000, direction: "credit", kind: "fee_reversal" })])).toEqual([]);
  });
  it("one reversal excuses one fee, not two the same size", () => {
    expect(kinds([fee("LATE FEE", 100), fee("LATE FEE", 100), line({ description: "FEE REVERSAL", amount: 100, direction: "credit", kind: "fee_reversal" })])).toEqual(["late_fee"]);
    const credit = (description: string, kind: StatementLine["kind"]) => line({ description, amount: 500, direction: "credit", kind });
    for (const other of [credit("BOOK SHOP", "refund"), credit("PAYMENT RECEIVED", "payment"), credit("CASHBACK", "cashback")]) expect(kinds([fee("LATE FEE", 500), other])).toEqual(["late_fee"]);
    for (const back of [credit("LATE CHARGE WAIVER", "cashback"), credit("INTEREST REVERSED", "refund")]) expect(kinds([fee("LATE FEE", 500), back])).toEqual([]);
  });
  it("questions a foreign-currency fee above what any card charges", () => {
    const abroad = line({ amount: 1000, foreign: { currency: "USD", amount: 12 } });
    expect(kinds([abroad, fee("FOREIGN CURRENCY TRANSACTION FEE", 35)])).toEqual([]);
    expect(kinds([abroad, fee("FOREIGN CURRENCY TRANSACTION FEE", 50)])).toEqual(["fx_fee_high"]);
  });
});

describe("a statement's record", () => {
  it("is clean when everything matched", () => {
    expect(checkRecord(statement(), now)).toMatchObject({ result: "balanced", concerns: [], total_due: 500, lines: 1 });
  });
  it("asks about a charge no email mentioned, except from a bank that never emails", () => {
    const withoutAlert = [{ key: "stmt:m1:ab", merchant: "MYSTERY SHOP", amount: 1234.5, date: "2026-12-04" }];
    const [c] = checkRecord(statement({ withoutAlert }), now).concerns;
    expect(c).toMatchObject({ key: "stmt:m1:ab:no_alert", kind: "no_alert" });
    expect(c.text).toContain("₹1,234.50 at MYSTERY SHOP on 4 Dec");
    expect(checkRecord(statement({ family: "au", withoutAlert }), now).concerns).toEqual([]);
  });
  it("names a promised refund the statement leaves out, and a card it doesn't know", () => {
    const c = checkRecord(statement({ refundsMissing: [{ id: "t1", merchant: null, amount: 90, day: "2026-12-01" }], unknownCards: ["7999"] }), now).concerns;
    expect(c.map((x) => x.kind)).toEqual(["unknown_card", "refund_not_billed"]);
  });
  it("trusts nothing from a statement that doesn't add up", () => {
    const r = checkRecord(statement({ tie: tie({ ok: false, how: null, totalDue: null }), lines: [fee("LATE FEE")] }), now);
    expect(r.result).toBe("didnt_balance");
    expect(r.concerns.map((c) => c.kind)).toEqual(["didnt_balance"]);
  });
  it("never calls a page it couldn't read a quiet month", () => {
    const empty = statement({ tie: tie({ how: "empty", debits: 0, totalDue: null }), lines: [] });
    expect(checkRecord({ ...empty, knownCharges: 0 }, now)).toMatchObject({ result: "no_activity", concerns: [] });
    const unread = checkRecord({ ...empty, knownCharges: 9 }, now);
    expect(unread.result).toBe("didnt_balance");
    expect(unread.concerns[0].text).toContain("changed its layout");
  });
});

describe("statements nobody has checked", () => {
  const none: StatementChecks = { version: 1, user_id: UID, checks: {} };
  const mail = (id: string, sentAt: string | null = "2026-12-16T05:00:00Z") =>
    ({ id, from: "Emailstatements.cards@hdfcbank.net", subject: "HDFC Bank Credit Card Statement", sentAt, files: ["1234XXXXXXXXXX02_15-12-2026_1.pdf"] });
  const ids = (mails: ReturnType<typeof mail>[], checks = none, rows: string[] = []) => waitingStatements(mails, checks, rows).map((w) => w.id);

  it("lists them oldest first, and forgets the ones already checked either way", () => {
    expect(ids([mail("b"), mail("a", "2026-11-16T05:00:00Z")])).toEqual(["a", "b"]);
    expect(ids([mail("a"), mail("b")], { ...none, checks: { a: checkRecord(statement({ gmail_id: "a" }), now) } }, ["stmt:b:fees:7402:2026-12"])).toEqual([]);
  });
  it("leaves out statements from before checking began, undated mail and other mail", () => {
    expect(ids([mail("old", "2026-10-31T05:00:00Z"), mail("undated", null), { ...mail("x"), subject: "Your account statement" }])).toEqual([]);
    expect(ids([mail("edge", "2026-10-31T19:00:00Z")])).toEqual(["edge"]); // already 1 November in India
  });
});

describe("the saved record", () => {
  const check = (gmail_id: string, added = 0): StatementCheck => checkRecord(statement({ gmail_id, added }), now);
  const store = (start: string | null, listed = start !== null) => {
    const box = { file: start };
    const sb = { storage: { from: () => ({
      download: async () => (box.file === null ? { data: null, error: { message: "broken" } } : { data: { text: async () => box.file }, error: null }),
      list: async () => ({ data: listed ? [{ name: "statement-checks.json" }] : [], error: null }),
      upload: async (_p: string, body: string) => { box.file = body; return { error: null }; },
    }) } } as unknown as SupabaseClient;
    return { sb, box };
  };
  it("starts empty, keeps earlier statements, and doesn't lose the first run's count on a second", async () => {
    const { sb } = store(null);
    await saveStatementChecks(sb, UID, [check("a", 3)]);
    await saveStatementChecks(sb, UID, [check("a", 0), check("b", 1)]);
    const saved = await loadStatementChecks(sb, UID);
    expect(Object.values(saved.checks).map((c) => [c.gmail_id, c.added])).toEqual([["a", 3], ["b", 1]]);
  });
  it("stops when the file is there but can't be read, instead of calling every statement unchecked", async () => {
    await expect(loadStatementChecks(store(null, true).sb, UID)).rejects.toThrow("broken");
  });
  it.each([["not json", "{"], ["someone else's", JSON.stringify({ version: 1, user_id: "other", checks: {} })], ["a list", JSON.stringify({ version: 1, user_id: UID, checks: [] })],
    ["a mislabelled entry", JSON.stringify({ version: 1, user_id: UID, checks: { a: { gmail_id: "b", cards: [], concerns: [], received_on: "2026-12-01" } } })]])(
    "refuses a damaged file: %s", (_n, raw) => expect(loadStatementChecks(store(raw).sb, UID)).rejects.toThrow());
});
