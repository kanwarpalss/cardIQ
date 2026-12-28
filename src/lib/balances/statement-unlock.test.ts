import { describe, expect, it } from "vitest";
import type { StatementCard, StatementMail } from "@/lib/statements/email-dates";
import { newerThanSaved, newestStatement, readStatementPoints, statementHasPoints } from "./statement-unlock";

// Real layouts, made-up endings, dates and balances.
const infinia: StatementCard = { id: "i", product_key: "hdfc_infinia", last4: "7402" };
const magnus: StatementCard = { id: "m", product_key: "axis_magnus_burgundy", last4: "7301" };
const hdfcMail = (day: string, ending = "02"): StatementMail => ({ id: day, from: "emailstatements.cards@hdfcbank.bank.in", subject: "Your HDFC Bank Infinia Credit Card Statement",
  sentAt: "2026-12-16T04:00:00Z", files: [`1234XXXXXXXXXX${ending}_${day}_1.pdf`] });

it("knows whose statements print points", () => {
  expect(["axis_magnus_burgundy", "hdfc_infinia", "hdfc_swiggy", "hsbc_premier", "icici_emeralde_private_metal"].map(statementHasPoints)).toEqual([true, true, false, false, false]);
});

it("picks the newest statement of that card only", () => {
  const mails = [hdfcMail("15-11-2026"), hdfcMail("15-12-2026"), hdfcMail("15-10-2026")];
  expect(newestStatement([infinia, magnus], mails, "i")).toMatchObject({ closed_on: "2026-12-15", mail: { id: "15-12-2026" } });
  expect(newestStatement([infinia, magnus], mails, "m")).toBeNull();
  expect(newestStatement([infinia, magnus], [], "i")).toBeNull();
});

it("doesn't ask again for a statement whose balance is already in, give or take Axis's day or two", () => {
  expect([newerThanSaved("2026-12-15", null), newerThanSaved("2026-12-15", "2026-11-15"), newerThanSaved("2026-12-15", "2026-12-14"), newerThanSaved("2026-12-15", "2026-12-20")])
    .toEqual([true, true, false, false]);
});

describe("the balance inside", () => {
  const hdfc = (last4: string) => [`A PERSON | Credit Card No. | 123456XXXXXX${last4}`, "Statement Date | 15 Oct, 2026", "Opening Balance | Feature + Bonus Reward | Disbursed | Adjusted/Lapsed",
    "Reward Points", "Points Earned", "1,00,000 | 5,000 | 0 | 500", "1,04,500"];
  it("is saved only to the card the statement names", () => {
    expect(readStatementPoints(infinia, hdfc("7402"))).toEqual({ balance: 104500, as_of: "2026-10-15" });
    expect(readStatementPoints(infinia, hdfc("9999"))).toBeNull();
  });
  it("is not guessed for a bank it can't read", () => expect(readStatementPoints({ ...infinia, product_key: "hsbc_premier" }, hdfc("7402"))).toBeNull());
});
