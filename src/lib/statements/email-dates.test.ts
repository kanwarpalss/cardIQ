// The wording and file-name layouts are real. Card endings and dates are made up.
import { describe, expect, it } from "vitest";
import { axisStatement, readStatementDates, STATEMENT_MAIL_QUERY, type StatementCard, type StatementMail } from "./email-dates";

const magnus: StatementCard = { id: "magnus", product_key: "axis_magnus_burgundy", last4: "7301" };
const magnus2: StatementCard = { id: "magnus2", product_key: "axis_magnus_burgundy", last4: "7108" };
const infinia: StatementCard = { id: "infinia", product_key: "hdfc_infinia", last4: "7402" };
const swiggy: StatementCard = { id: "swiggy", product_key: "hdfc_swiggy", last4: "7806" };
const emeralde: StatementCard = { id: "emeralde", product_key: "icici_emeralde_private_metal", last4: "7907" };
const travel: StatementCard = { id: "travel", product_key: "hsbc_travelone", last4: "7604" };
const premier: StatementCard = { id: "premier", product_key: "hsbc_premier", last4: "7503" };
const all = [magnus, magnus2, infinia, swiggy, emeralde, travel, premier];

const mail = (from: string, subject: string, files: string[] = [], sentAt = "2026-12-19T10:00:00.000Z"): StatementMail =>
  ({ from, subject, files, sentAt });
const axis = (ending: string, month: string, sentAt: string) =>
  mail("Axis Bank cc.statements@axis.bank.in", `Your Axis Bank Magnus Burgundy Credit Card Statement ending XX${ending} - ${month}`, ["Credit Card Statement.pdf"], sentAt);
const read = (mails: StatementMail[], cards = all) =>
  Object.fromEntries([...readStatementDates(cards, mails)].map(([id, d]) => [id, d]));

it("reads HDFC's exact date from the file name, and follows a replaced card by its product", () => {
  const found = read([
    mail("HDFC Bank Emailstatements.cards@hdfcbank.bank.in", "Your HDFC Bank - Infinia Credit Card Statement - December-2026", ["1234XXXXXXXXXX02_15-12-2026_161.pdf"]),
    mail("Emailstatements.cards@hdfcbank.net", "Your HDFC Bank - Infinia Credit Card Statement - January-2023", ["1234XXXXXXXXXX99_15-01-2023.PDF"]),
    mail("Emailstatements.cards@hdfcbank.bank.in", "Your HDFC Bank - Swiggy BLCK HDFC Bank Credit Card Statement - December-2026", ["5678XXXXXXXXXX55_16-12-2026_442.pdf"]),
  ]);
  expect(found.infinia.closes).toEqual(["2023-01-15", "2026-12-15"]);
  expect(found.swiggy.closes).toEqual(["2026-12-16"]);
});

it("reads ICICI's period from the subject and ignores another ICICI card's statement", () => {
  const subject = "ICICI Bank Credit Card Statement for the period  November 19 2026 to December 18 2026";
  const found = read([
    mail("credit_cards@icici.bank.in", subject, ["1234XXXXXXXX7907_123_Retail_Emeralde_Private_Metal_A.pdf"]),
    mail("credit_cards@icici.bank.in", "ICICI Bank Credit Card Statement for the period  October 10 2026 to November 9 2026", ["4321XXXXXXXX8888_1_Retail_Sapphiro_NORM.pdf"]),
  ]);
  expect(found.emeralde.closes).toEqual(["2026-12-18"]);
});

it("works out Axis's closing day from when it writes, whichever late or past-midnight send comes along", () => {
  const found = read([
    axis("01", "October 2026", "2026-10-19T11:00:00.000Z"),
    axis("01", "November 2026", "2026-11-19T10:08:00.000Z"),
    axis("01", "June 2026", "2026-06-19T19:59:00.000Z"), // already the 20th in India
    axis("01", "May 2026", "2026-05-20T03:43:00.000Z"), // sent a day late
    axis("08", "December 2026", "2026-12-11T10:14:00.000Z"),
    axis("77", "December 2026", "2026-12-05T10:14:00.000Z"), // a card that isn't saved, and two saved cards share the product
  ].concat([axis("01", "December 2026", "2026-12-19T14:55:00.000Z")]));
  expect(found.magnus.closes).toEqual(["2026-05-18", "2026-06-18", "2026-10-18", "2026-11-18", "2026-12-18"]);
  expect(found.magnus2.closes).toEqual(["2026-12-10"]);
});

it("reads HSBC's date from the statement file, not the terms sent with it", () => {
  const found = read([mail("creditcardstatement@mail.hsbc.bank.in", "Your HSBC Credit Card statement (HSBC TRAVELONE CREDIT CARD)",
    ["Most Important Terms & Conditions.pdf", "20261022.pdf"])]);
  expect(found.travel).toEqual({ closes: ["2026-10-22"], suggestedDay: null });
});

it("only suggests a day when the bank's notice doesn't say which card it is for", () => {
  const notice = mail("campaign@mail.hsbc.bank.in", "HSBC Statement Ready Notification", [], "2026-12-23T01:37:00.000Z");
  const found = read([notice, mail("campaign@mail.hsbc.bank.in", "Your statement of offers", [], "2026-12-05T01:37:00.000Z")]);
  expect(found.premier).toEqual({ closes: [], suggestedDay: 22 });
  expect(found.magnus).toEqual({ closes: [], suggestedDay: null });
});

it.each([
  ["a lookalike sender", mail("cc.statements@axis.bank.in.example.com", "Your Axis Bank Magnus Burgundy Credit Card Statement ending XX01 - December 2026")],
  ["an impossible date", mail("Emailstatements.cards@hdfcbank.net", "Your HDFC Bank - Infinia Credit Card Statement", ["1234XXXXXXXXXX02_31-02-2026.pdf"])],
  ["an unknown month", axis("01", "Smarch 2026", "2026-12-19T10:00:00.000Z")],
  ["a missing sent time", { ...axis("01", "December 2026", ""), sentAt: null }],
  ["an empty email", mail("", "")],
])("takes no date from %s", (_, bad) => {
  expect(Object.values(read([bad])).flatMap((d) => d.closes)).toEqual([]);
});

it("searches only the statement senders", () => {
  expect(STATEMENT_MAIL_QUERY).toContain("from:cc.statements@axis.bank.in");
  expect(STATEMENT_MAIL_QUERY).toMatch(/^newer_than:2y subject:statement \{from:/);
});

describe("axisStatement", () => {
  const mail = (subject: string, from = "Axis Bank cc.statements@axis.bank.in") => ({ from, subject, sentAt: null, files: [] });
  it("reads the card ending and month", () => {
    expect(axisStatement(mail("Your Axis Bank Magnus Burgundy Credit Card Statement ending XX01 - January 2027"))).toEqual({ ending: "01", month: "January 2027" });
  });
  it("ignores other banks and other Axis mail", () => {
    expect(axisStatement(mail("Statement ending XX01 - January 2027", "x@hdfcbank.net"))).toBeNull();
    expect(axisStatement(mail("Your account statement"))).toBeNull();
  });
});
