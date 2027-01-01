import { describe, expect, it } from "vitest";
import type { StatementCard, StatementMail } from "@/lib/statements/email-dates";
import { estimateNote, isEstimate, isStatementFile, newerThanSaved, readStatementPoints, statementGives, statementsOf, waitingStatements } from "./statement-unlock";

// Real layouts, made-up endings, dates and balances.
const infinia: StatementCard = { id: "i", product_key: "hdfc_infinia", last4: "7402" };
const magnus: StatementCard = { id: "m", product_key: "axis_magnus_burgundy", last4: "7301" };
const emeralde: StatementCard = { id: "e", product_key: "icici_emeralde_private_metal", last4: "7508" };
const travelone: StatementCard = { id: "t", product_key: "hsbc_travelone", last4: "7609" };
const CARDS = [infinia, magnus, emeralde, travelone];
const NOW = new Date("2027-01-01T06:00:00Z");
const hdfcMail = (day: string, ending = "02"): StatementMail => ({ id: day, from: "emailstatements.cards@hdfcbank.bank.in", subject: "Your HDFC Bank Infinia Credit Card Statement",
  sentAt: "2026-12-16T04:00:00Z", files: [`1234XXXXXXXXXX${ending}_${day}_1.pdf`] });
const iciciMail = (from: string, to: string): StatementMail => ({ id: to, from: "credit_cards@icici.bank.in", subject: `ICICI Bank Credit Card Statement for the period  ${from} to ${to}`,
  sentAt: "2026-12-19T04:00:00Z", files: ["1234XXXXXXXX7508_123455_Retail_Emeralde_Private_Metal_A.pdf"] });
const hsbcMail = (file: string): StatementMail => ({ id: file, from: "creditcardstatement@mail.hsbc.bank.in", subject: "Your HSBC Credit Card statement (HSBC TRAVELONE CREDIT CARD)",
  sentAt: "2026-10-22T04:00:00Z", files: ["Most Important Terms & Conditions.pdf", file] });
const ICICI = [iciciMail("November 19 2026", "December 18 2026"), iciciMail("September 19 2026", "October 18 2026"), iciciMail("October 19 2026", "November 18 2026")];

it("knows what each card's statement gives", () => {
  expect(["axis_magnus_burgundy", "hdfc_infinia", "hsbc_travelone", "icici_emeralde_private_metal", "hdfc_swiggy", "hsbc_premier", "amex_platinum_travel"].map(statementGives))
    .toEqual(["read", "read", "pick", "earned", null, null, null]);
});

it("finds that card's statements only, oldest first, each closing date once", () => {
  const mails = [hdfcMail("15-11-2026"), hdfcMail("15-12-2026"), hdfcMail("15-10-2026"), { ...hdfcMail("15-12-2026"), id: "sent again" }];
  expect(statementsOf([infinia, magnus], mails, "i").map((s) => s.closed_on)).toEqual(["2026-10-15", "2026-11-15", "2026-12-15"]);
  expect(statementsOf([infinia, magnus], mails, "m")).toEqual([]);
  expect(statementsOf([infinia, magnus], [], "i")).toEqual([]);
});

it("doesn't ask again for a statement whose balance is already in, give or take Axis's day or two", () => {
  expect([newerThanSaved("2026-12-15", null), newerThanSaved("2026-12-15", "2026-11-15"), newerThanSaved("2026-12-15", "2026-12-14"), newerThanSaved("2026-12-15", "2026-12-20")])
    .toEqual([true, true, false, false]);
});

describe("which statements are worth opening", () => {
  const waiting = (card: StatementCard, mails: StatementMail[], saved: string | null, now = NOW) => waitingStatements(CARDS, mails, card, saved, now).map((s) => s.closed_on);
  it("only the newest, when it prints a balance", () => {
    expect(waiting(infinia, [hdfcMail("15-11-2026"), hdfcMail("15-12-2026")], "2026-09-15")).toEqual(["2026-12-15"]);
    expect(waiting(travelone, [hsbcMail("20261022.pdf"), hsbcMail("20260922.pdf")], null)).toEqual(["2026-10-22"]);
    expect(waiting(travelone, [hsbcMail("20261022.pdf")], "2026-11-02")).toEqual([]);
  });
  it("every month since the saved balance, when it prints only what was earned", () => {
    expect(waiting(emeralde, ICICI, "2026-10-01")).toEqual(["2026-10-18", "2026-11-18", "2026-12-18"]);
    expect(waiting(emeralde, ICICI, "2026-11-17")).toEqual(["2026-11-18", "2026-12-18"]);
    expect(waiting(emeralde, ICICI, "2026-11-18")).toEqual(["2026-12-18"]); // that month is already in
    expect(waiting(emeralde, ICICI, "2026-12-18")).toEqual([]);
    // Sent again with its closing day corrected: one month, not two.
    expect(waiting(emeralde, [...ICICI, iciciMail("November 19 2026", "December 17 2026")], "2026-10-20")).toEqual(["2026-11-18", "2026-12-18"]);
  });
  it("nothing to add to without a saved balance, or from one older than the emails searched", () => {
    expect(waiting(emeralde, ICICI, null)).toEqual([]);
    expect(waiting(emeralde, ICICI, "2024-12-01")).toEqual([]);
  });
  it("a long gap comes in batches from the oldest month, so none is skipped", () => {
    const names = ["January", "February", "March", "April", "May", "June", "July", "August"];
    const mails = names.slice(1).map((m, i) => iciciMail(`${names[i]} 19 2026`, `${m} 18 2026`));
    expect(waiting(emeralde, mails, "2026-01-20")).toEqual(["2026-02-18", "2026-03-18", "2026-04-18", "2026-05-18", "2026-06-18", "2026-07-18"]);
    expect(waiting(emeralde, mails, "2026-07-18")).toEqual(["2026-08-18"]);
  });
});

it("tries only the statement, never the unlocked terms HSBC sends beside it", () => {
  expect(["20261022.pdf", "Most Important Terms & Conditions.pdf"].map((f) => isStatementFile("hsbc_travelone", f))).toEqual([true, false]);
  expect(["1234XXXXXXXX7508_123455_Retail_Emeralde_Private_Metal_A.pdf", "Offers.pdf"].map((f) => isStatementFile("icici_emeralde_private_metal", f))).toEqual([true, false]);
  expect(isStatementFile("axis_magnus_burgundy", "Credit Card Statement.pdf")).toBe(true);
});

it("marks a worked-out balance by its note, and nothing else", () => {
  const base = { balance: 120000, as_of: "2026-12-01" };
  expect(estimateNote(base, 3200)).toBe("About: 1,20,000 on 1 Dec 2026, plus 3,200 from statements since");
  expect(estimateNote(base, -450)).toBe("About: 1,20,000 on 1 Dec 2026, less 450 from statements since");
  expect([estimateNote(base, 0), "From the statement you unlocked", "", null, undefined].map(isEstimate)).toEqual([true, false, false, false, false]);
});

describe("the balance inside", () => {
  const hdfc = (last4: string) => [`A PERSON | Credit Card No. | 123456XXXXXX${last4}`, "Statement Date | 15 Oct, 2026", "Opening Balance | Feature + Bonus Reward | Disbursed | Adjusted/Lapsed",
    "Reward Points", "Points Earned", "1,00,000 | 5,000 | 0 | 500", "1,04,500"];
  it("is saved only to the card the statement names", () => {
    expect(readStatementPoints(infinia, hdfc("7402"))).toEqual({ balance: 104500, as_of: "2026-10-15" });
    expect(readStatementPoints(infinia, hdfc("9999"))).toBeNull();
  });
  it("is not guessed for a bank it can't read", () => expect(readStatementPoints({ ...infinia, product_key: "hsbc_travelone" }, hdfc("7402"))).toBeNull());
});
