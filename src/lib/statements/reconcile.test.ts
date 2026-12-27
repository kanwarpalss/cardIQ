import { describe, expect, it } from "vitest";
import type { StatementLine } from "./parse";
import { alertSpans, amountAgreement, bankFeeRows, emiNamesPurchase, familiarMerchant, followCovered, isBankFeeRow, matchLines, merchantsAgree, numberInUse, planRemovals, releasedHolds, secondPass, statementLineKey, statementMerchant, statementsWaiting, type DbTxn, type RemovalCandidate, type StmtLineRef } from "./reconcile";

const line = (over: Partial<StmtLineRef> & { key: string }): StmtLineRef => ({
  date: "2026-10-04",
  description: "SPOTIFY",
  merchant: "SPOTIFY",
  amount: 299,
  direction: "debit",
  kind: "purchase",
  foreign: null,
  cardLast4: "7301",
  page: 1,
  ...over,
});
const txn = (over: Partial<DbTxn> & { id: string }): DbTxn => ({
  card_last4: "7301",
  amount_inr: 299,
  txn_type: "debit",
  day: "2026-10-04",
  original_currency: "INR",
  original_amount: 299,
  ...over,
});

describe("amountAgreement", () => {
  it("needs the exact rupee amount for INR alerts", () => {
    expect(amountAgreement(line({ key: "a" }), txn({ id: "1" }))).toBe("exact");
    expect(amountAgreement(line({ key: "a", amount: 299.01 }), txn({ id: "1" }))).toBeNull();
  });

  it("matches foreign alerts on the original amount, or within 5% when the statement omits the currency", () => {
    const usd = txn({ id: "1", amount_inr: 388.7, original_currency: "USD", original_amount: 5.46 });
    expect(amountAgreement(line({ key: "a", amount: 404.64, foreign: { currency: "USD", amount: 5.46 } }), usd)).toBe("foreign");
    expect(amountAgreement(line({ key: "a", amount: 404.64 }), usd)).toBe("foreign_inr_approx");
    expect(amountAgreement(line({ key: "a", amount: 500 }), usd)).toBeNull();
  });
});

describe("matchLines", () => {
  it("pairs one-to-one: two identical coffees need two alerts", () => {
    const lines = [line({ key: "a", amount: 204.75 }), line({ key: "b", amount: 204.75 })];
    const r = matchLines(lines, [txn({ id: "1", amount_inr: 204.75 })]);
    expect(r.matches).toHaveLength(1);
    expect(r.unmatchedLines).toHaveLength(1);
  });

  it("respects card, direction and the 3-day window", () => {
    const l = line({ key: "a" });
    expect(matchLines([l], [txn({ id: "1", card_last4: "1111" })]).matches).toHaveLength(0);
    expect(matchLines([l], [txn({ id: "1", txn_type: "credit" })]).matches).toHaveLength(0);
    expect(matchLines([l], [txn({ id: "1", day: "2026-10-08" })]).matches).toHaveLength(0);
    expect(matchLines([l], [txn({ id: "1", day: "2026-10-07" })]).matches).toHaveLength(1);
  });

  it("prefers the nearest date when two alerts could pair", () => {
    const r = matchLines([line({ key: "a" })], [txn({ id: "far", day: "2026-10-01" }), txn({ id: "near", day: "2026-10-04" })]);
    expect(r.matches[0].txn.id).toBe("near");
  });

  it("pairs across a reissued card's old and new numbers only when told they're one account", () => {
    const l = line({ key: "a", cardLast4: "7705" });
    const t = txn({ id: "1", card_last4: "0724" });
    expect(matchLines([l], [t]).matches).toHaveLength(0);
    expect(matchLines([l], [t], (n) => (n === "0724" ? "7705" : n)).matches).toHaveLength(1);
  });
});

describe("secondPass", () => {
  it("treats an exact amount posted within 10 days as already present", () => {
    const r = secondPass([line({ key: "a", date: "2026-10-12" })], [txn({ id: "1", day: "2026-10-04" })], () => null);
    expect(r.latePosted).toHaveLength(1);
    expect(r.unmatchedLines).toHaveLength(0);
  });

  it("pairs a hotel hold with its settled charge by merchant, up to 21 days later", () => {
    const hold = txn({ id: "1", day: "2025-12-03", amount_inr: 251834.26, original_currency: "USD", original_amount: 2800.87 });
    const charge = line({ key: "a", date: "2025-12-15", amount: 222706.48, description: "HAMPTON INNS,SUNNYVALE HOTELS" });
    const r = secondPass([charge], [hold], () => "Hampton");
    expect(r.repriced).toHaveLength(1);
  });

  it("leaves a different merchant's charge missing, so it gets added", () => {
    const r = secondPass([line({ key: "a", amount: 500, description: "NOBROKER TECHNOLOGIES" })], [txn({ id: "1", amount_inr: 450 })], () => "Swiggy");
    expect(r.unmatchedLines).toHaveLength(1);
  });

  it("won't call a 10x difference the same purchase", () => {
    const r = secondPass([line({ key: "a", amount: 22317.42, description: "HERTZ RENT A CAR" })], [txn({ id: "1", amount_inr: 195216.84 })], () => "Hertz Rent A");
    expect(r.repriced).toHaveLength(0);
  });
});

describe("merchantsAgree", () => {
  it("matches on a meaningful shared word, not on city or filler words", () => {
    expect(merchantsAgree("Hampton", "HAMPTON INNS,SUNNYVALE HOTELS")).toBe(true);
    expect(merchantsAgree("Irctc Smart", "SMARTBUY IRCTC BANGALORE")).toBe(true);
    expect(merchantsAgree("Bangalore Payments", "SWIGGY BANGALORE")).toBe(false);
    expect(merchantsAgree(null, "ANY")).toBe(false);
  });
});

describe("numberInUse", () => {
  const txns = [txn({ id: "1", card_last4: "7705", day: "2019-12-20" }), txn({ id: "2", card_last4: "0724", day: "2020-01-14" }), txn({ id: "3", card_last4: "0724", day: "2020-10-16" }), txn({ id: "4", card_last4: "7206", day: "2020-11-09" })];
  const spans = alertSpans(txns);
  it("picks the number whose alerts cover that day, or the nearest", () => {
    expect(numberInUse(["7705", "0724", "7206"], "2020-05-01", spans, "7705")).toBe("0724");
    expect(numberInUse(["7705", "0724", "7206"], "2023-01-01", spans, "7705")).toBe("7206");
    expect(numberInUse(["7705", "0724", "7206"], "2019-12-01", spans, "7705")).toBe("7705");
  });
  it("keeps the printed number when it's in use that day", () => {
    expect(numberInUse(["0724", "7206"], "2020-05-01", spans, "0724")).toBe("0724");
  });
});

describe("statementLineKey", () => {
  const l: StatementLine & { cardLast4: string } = { date: "2026-10-04", description: "X", merchant: "X", amount: 1, direction: "debit", kind: "purchase", foreign: null, cardLast4: "1", page: 1 };
  it("is stable, prefixed, and distinct per occurrence", () => {
    expect(statementLineKey("g", l, 1)).toBe(statementLineKey("g", l, 1));
    expect(statementLineKey("g", l, 1)).toMatch(/^stmt:g:[0-9a-f]{16}$/);
    expect(statementLineKey("g", l, 1)).not.toBe(statementLineKey("g", l, 2));
  });
});

describe("bank alerts win over merchant receipts", () => {
  it("gives a statement line to the bank's alert when a receipt for the same charge also fits", () => {
    // Real case: a Tada receipt (SGD 14.68) and HDFC's alert (₹912.64) for one ride.
    const l = line({ key: "tada", amount: 912.64, foreign: { currency: "SGD", amount: 14.68 } });
    const receipt = txn({ id: "receipt", amount_inr: 909.72, original_currency: "SGD", original_amount: 14.68, fromBank: false });
    const alert = txn({ id: "alert", amount_inr: 912.64, original_amount: 912.64 });
    for (const order of [[receipt, alert], [alert, receipt]]) {
      const out = matchLines([l], order);
      expect(out.matches.map((m) => m.txn.id)).toEqual(["alert"]);
      expect(out.unmatchedTxns.map((t) => t.id)).toEqual(["receipt"]);
    }
  });

  it("still matches a receipt when it is the only record of the charge", () => {
    const out = matchLines([line({ key: "a" })], [txn({ id: "receipt", fromBank: false })]);
    expect(out.matches).toHaveLength(1);
  });
});

describe("followCovered", () => {
  const monthly = ["2025-07-19", "2025-08-19", "2025-09-19", "2025-10-19"];
  it("needs a statement before the day and an unbroken run of statements 21 days past it", () => {
    expect(followCovered(monthly, "2025-08-25")).toBe(true);
    expect(followCovered(monthly, "2025-10-01")).toBe(false); // nothing 21 days later yet
    expect(followCovered(monthly, "2025-07-01")).toBe(false); // nothing before
    expect(followCovered(["2025-07-19", "2025-10-19"], "2025-08-25")).toBe(false); // missing months
  });
});

describe("planRemovals", () => {
  const c = (over: Partial<RemovalCandidate> & { id: string }): RemovalCandidate => ({
    kind: "not_on_statement", account: "7301", day: "2025-08-10", direction: "debit", amount: 500, foreign: null,
    followCovered: true, emiEvidence: false, ...over,
  });
  const reasons = (p: ReturnType<typeof planRemovals>) => Object.fromEntries([...p.remove, ...p.keep].map((x) => [x.id, x.reason]));

  it("removes second copies and charges a covered statement never billed", () => {
    expect(reasons(planRemovals([c({ id: "dup", kind: "duplicate" }), c({ id: "hold" })]))).toEqual({ dup: "second_copy", hold: "not_charged" });
  });

  it("removes a hold and its release together, even without the next statement", () => {
    const p = planRemovals([
      c({ id: "d", followCovered: false }),
      c({ id: "r", direction: "credit", day: "2025-08-12", followCovered: false }),
    ]);
    expect(reasons(p)).toEqual({ d: "hold_released", r: "hold_released" });
  });

  it("pairs zero-rupee foreign holds by their foreign amount", () => {
    const fx = { currency: "LKR", amount: 1410 };
    const p = planRemovals([c({ id: "d", amount: 0, foreign: fx }), c({ id: "r", amount: 0, foreign: fx, direction: "credit" }), c({ id: "x", amount: 0, foreign: { currency: "LKR", amount: 99 }, direction: "credit", followCovered: false })]);
    expect(reasons(p)).toEqual({ d: "hold_released", r: "hold_released", x: "next_statement_missing" });
  });

  it("keeps a charge whose next statement isn't available", () => {
    expect(reasons(planRemovals([c({ id: "late", followCovered: false })]))).toEqual({ late: "next_statement_missing" });
  });

  it("keeps one copy of a purchase the bank turned into EMI and removes the rest", () => {
    const p = planRemovals([c({ id: "a", amount: 45916.5, emiEvidence: true }), c({ id: "b", amount: 45916.5, emiEvidence: true })]);
    expect(reasons(p)).toEqual({ a: "shown_as_emi", b: "second_copy" });
  });

  it("never pairs a debit with a credit of a different amount or more than a week apart", () => {
    const p = planRemovals([c({ id: "d", followCovered: false }), c({ id: "r1", direction: "credit", amount: 499, followCovered: false }), c({ id: "r2", direction: "credit", day: "2025-08-20", followCovered: false })]);
    expect(p.remove).toEqual([]);
  });
});

describe("emiNamesPurchase", () => {
  it("recognises a merchant-EMI instalment by the merchant named after M-", () => {
    // Real case: "Razorpay Payments" is all generic words, so name matching alone missed it.
    expect(emiNamesPurchase("Razorpay Payments", "M-RAZORPAY PAYMENTS ,P:01,0000976 (Ref# 0999)")).toBe(true);
    expect(emiNamesPurchase("Croma", "M-CROMA RETAIL ,P:01,0001")).toBe(true);
  });

  it("doesn't tie an unrelated purchase or a bank EMI to it", () => {
    expect(emiNamesPurchase("Swiggy", "M-RAZORPAY PAYMENTS ,P:01,0000976")).toBe(false);
    expect(emiNamesPurchase("Razorpay Payments", "OFFUS EMI,PRIN NB:01,00000095837424")).toBe(false);
    expect(emiNamesPurchase(null, "M-RAZORPAY PAYMENTS ,P:01,0000976")).toBe(false);
  });
});

// Made-up amounts. Each case is a way the December 2026 statements would have been read wrongly.
describe("one alert the bank bills in parts", () => {
  const usd = (key: string, amount: number, inr: number, over: Partial<StmtLineRef> = {}) =>
    line({ key, description: "SKYWAY AIR,AUSTIN AIRLINES", amount: inr, foreign: { currency: "USD", amount }, ...over });
  const alert = txn({ id: "t", amount_inr: 15000, original_currency: "USD", original_amount: 160 });

  it("adds neither part, and doesn't call one a repriced hold", () => {
    const r = secondPass([usd("a", 90, 8500), usd("b", 70, 6600)], [alert], () => "Skyway");
    expect(r.unmatchedLines).toEqual([]);
    expect(r.repriced).toEqual([]);
    expect(r.splitBilled[0].lines.map((l) => l.key)).toEqual(["a", "b"]);
  });
  it("leaves a third, separate ticket to be added", () => {
    const r = secondPass([usd("a", 90, 8500), usd("x", 45, 4300), usd("b", 70, 6600)], [alert], () => "Skyway");
    expect(r.unmatchedLines.map((l) => l.key)).toEqual(["x"]);
  });
  it.each([
    ["the parts don't add up", usd("b", 71, 6700), "Skyway"],
    ["the parts are on different days", usd("b", 70, 6600, { date: "2026-10-05" }), "Skyway"],
    ["the merchant is someone else", usd("b", 70, 6600), "Harbour Books"],
    ["a part was refunded", usd("b", 70, 6600, { direction: "credit" }), "Skyway"],
  ])("doesn't join lines when %s", (_, second, merchant) => {
    expect(secondPass([usd("a", 90, 8500), second], [alert], () => merchant).splitBilled).toEqual([]);
  });
});

describe("a hold that was given back", () => {
  const hold = txn({ id: "hold", amount_inr: 3300, original_currency: "USD", original_amount: 35 });
  const release = txn({ id: "back", amount_inr: 3310, txn_type: "credit", day: "2026-10-06", original_currency: "USD", original_amount: 35 });
  const bill = line({ key: "bill", description: "LOCKERBOX,AUSTIN", amount: 2400, foreign: { currency: "USD", amount: 25 } });

  it("leaves the final bill to be added, because the pair nets to zero", () => {
    const r = secondPass([bill], [hold, release], () => "Lockerbox");
    expect(r.unmatchedLines.map((l) => l.key)).toEqual(["bill"]);
    expect(r.repriced).toEqual([]);
  });
  it("still treats an unreleased hold as the same purchase", () => {
    expect(secondPass([bill], [hold], () => "Lockerbox").unmatchedLines).toEqual([]);
  });
  it("needs the credit afterwards, within a week, in the same money and on the same card", () => {
    expect([...releasedHolds([hold, release])].sort()).toEqual(["back", "hold"]);
    for (const over of [{ day: "2026-10-03" }, { day: "2026-10-12" }, { original_amount: 34 }, { card_last4: "1111" }, { original_currency: "INR" }])
      expect(releasedHolds([hold, { ...release, ...over }]).size).toBe(0);
  });
  it("uses one credit for one hold", () => {
    expect(releasedHolds([hold, { ...hold, id: "hold2" }, release]).size).toBe(2);
  });
});

describe("bank fees become one row a month", () => {
  const fee = (over: Partial<StatementLine>) => ({ ...line({ key: "", kind: "fee", description: "FOREIGN CURRENCY TRANSACTION FEE", amount: 10.1 }), ...over, cardLast4: "7301" });

  it("adds up each calendar month to the paisa, dated on its last fee", () => {
    const rows = bankFeeRows("m1", [fee({}), fee({ date: "2026-10-31", amount: 20.2, description: "GST" }), fee({ date: "2026-11-02", amount: 5 })]);
    expect(rows.map(({ day, amount, direction }) => ({ day, amount, direction }))).toEqual([
      { day: "2026-10-31", amount: 30.3, direction: "debit" }, { day: "2026-11-02", amount: 5, direction: "debit" }]);
    expect(rows[0].items).toHaveLength(2);
  });
  it("ignores purchases, payments and cashback", () => {
    expect(bankFeeRows("m1", (["purchase", "refund", "payment", "cashback", "emi", "other_credit"] as const).map((kind) => fee({ kind })))).toEqual([]);
  });
  it("takes off a fee the bank reversed, and adds nothing when they cancel out", () => {
    const back = fee({ kind: "fee_reversal", direction: "credit", amount: 4.1 });
    expect(bankFeeRows("m1", [fee({}), back])[0]).toMatchObject({ amount: 6, direction: "debit" });
    expect(bankFeeRows("m1", [fee({ amount: 4.1 }), back])).toEqual([]);
    expect(bankFeeRows("m1", [back])[0]).toMatchObject({ amount: 4.1, direction: "credit" });
  });
  it("gives the same key every run, so running twice adds nothing", () => {
    const key = bankFeeRows("m1", [fee({})])[0].key;
    expect(bankFeeRows("m1", [fee({}), fee({ date: "2026-10-09" })])[0].key).toBe(key);
    expect(bankFeeRows("m2", [fee({})])[0].key).not.toBe(key);
    expect(isBankFeeRow(key)).toBe(true);
    expect(isBankFeeRow(statementLineKey("m1", fee({}), 1))).toBe(false);
  });
});

describe("a new statement waiting to be added", () => {
  const now = new Date("2027-01-25T06:00:00Z");
  const rows = [{ card_last4: "7301", gmail_message_id: "stmt:dec:fees:7301:2026-12" }, { card_last4: "7301", gmail_message_id: "stmt:nov:ab12" }];
  const mail = (id: string, over = {}) => ({ id, ending: "01", receivedAt: "2027-01-19T06:00:00Z", ...over });
  const ids = (mails: ReturnType<typeof mail>[], held = rows) => statementsWaiting(mails, held, now).map((m) => m.id);

  it("names only the one not added yet", () => {
    expect(ids([mail("jan"), mail("dec", { receivedAt: "2026-12-19T06:00:00Z" }), mail("nov", { receivedAt: "2026-12-01T06:00:00Z" })])).toEqual(["jan"]);
  });
  it("goes quiet once any of its lines are in", () => {
    expect(ids([mail("jan")], [...rows, { card_last4: "7301", gmail_message_id: "stmt:jan:cd34" }])).toEqual([]);
  });
  it("leaves alone cards nobody tracks, old statements and undated mail", () => {
    expect(ids([mail("a", { ending: "77" }), mail("b", { receivedAt: "2026-11-19T06:00:00Z" }), mail("c", { receivedAt: null })])).toEqual([]);
    expect(ids([mail("jan")], [{ card_last4: "7301", gmail_message_id: "stmt:nov:ab12" }])).toEqual([]);
  });
});

describe("a statement line takes the name cardIQ already uses", () => {
  const stored = [
    { merchant: "Best Western", day: "2026-10-04", category: "Travel" },
    { merchant: "Best Buy", day: "2026-09-01", category: "Old" },
    { merchant: "Best Buy", day: "2026-10-02", category: "Shopping" },
    { merchant: "India Services", day: "2026-10-04", category: "x" },
    { merchant: null, day: "2026-10-04", category: "x" },
  ];
  it("drops the city Axis prints after a comma", () => {
    expect(statementMerchant("BEST BUY,AUSTIN")).toBe("BEST BUY");
    expect(statementMerchant("SPOTIFY")).toBe("SPOTIFY");
    expect(statementMerchant(",AUSTIN")).toBe(",AUSTIN");
  });
  it("needs every distinctive word, and takes the nearest day", () => {
    expect(familiarMerchant("BEST BUY,AUSTIN", "2026-10-04", stored)?.category).toBe("Shopping");
  });
  it("doesn't match on a city, or on words every company uses", () => {
    expect(familiarMerchant("HARBOUR BOOKS,WESTERN", "2026-10-04", stored)).toBeNull();
    expect(familiarMerchant("UBER INDIA SERVICES", "2026-10-04", stored)).toBeNull();
  });
});
