// The wording and layout of each email are real. Names, card endings, amounts,
// reference numbers and dates are made up.
import { describe, expect, it } from "vitest";
import { controlQuery, mergePayments, readControlMail, readDay, refundToCards, type Payment } from "./mail";

const mail = (from: string, subject: string, body: string, receivedAt = "2026-12-19T06:00:00Z") => readControlMail({ id: "m1", from, subject, body, receivedAt });
const CRED = "CRED protect@cred.club";
const bill = (amount = "₹1,23,456.78", tail = "") =>
  `Asha, your credit card bill for December has been generated Axis Bank •••• 7301 bill summary total amount due ${amount} minimum due ₹2,500.00 due date January 07, 2027 bill generated on Dec 17, 2026 pay before the due date to avoid interest charges & protect your credit score.${tail}`;
const NEW_BILL = "Important : New bill for your Axis Bank card XXXX-7301 is here";

describe("bills", () => {
  it("reads CRED's new bill and smart statement the same way", () => {
    const fact = { kind: "bill", id: "m1", bank: "Axis", last4: "7301", total: 123456.78, dueOn: "2027-01-07", billedOn: "2026-12-17" };
    expect(mail(CRED, NEW_BILL, bill())).toEqual(fact);
    expect(mail(CRED, "Important : New smart statement for your Axis Bank card XXXX-7301 is here", bill())).toEqual(fact);
  });
  it("never takes the minimum due, or the charges CRED quotes further down, for the total", () => {
    expect(mail(CRED, NEW_BILL, bill("₹2,475.00", " CRED Protect helped you identify ₹13,068.69 in extra charges"))).toMatchObject({ total: 2475 });
  });
  it.each(["-₹208.86", "₹-208.86", "- ₹ 208.86"])("reads money the bank owes as a minus: %s", (amount) => {
    expect(mail(CRED, NEW_BILL, bill(amount))).toMatchObject({ total: -208.86 });
  });
  it("reads HSBC's own reminder", () => {
    expect(mail("HSBC hsbc@hsbc.bank.in", "Reminder: Payment due on your HSBC Credit Card",
      "Dear Customer, This is a reminder that payment is due on your HSBC Credit Card ending with 7503 by 07-JAN-2027. * Total amount due: INR 12,580.50 * Minimum amount due: INR 125.81"))
      .toMatchObject({ kind: "bill", bank: "HSBC", last4: "7503", total: 12580.5, dueOn: "2027-01-07", billedOn: null });
  });
  it("says so when a bill email can't be read, instead of skipping it", () => {
    expect(mail(CRED, NEW_BILL, "Your bill is ready. Open the app to see it.")).toBe("unread");
    expect(mail(CRED, NEW_BILL, bill().replace("January 07, 2027", "January 37, 2027"))).toBe("unread");
    expect(mail(CRED, NEW_BILL, bill().replace("2027", "2037"))).toBe("unread");
  });
  it.each(["Important\u00a0: New bill for your Axis Bank card", "Important: New bill for your Axis Bank card", " Important :  New  bill for your Axis Bank card", "New bill for your Axis Bank card"])(
    "isn't thrown by spacing in the subject: %j", (subject) => expect(mail(CRED, subject, bill())).toMatchObject({ kind: "bill" }));
  it("reads a body full of unbreakable spaces", () => expect(mail(CRED, NEW_BILL, bill().replace(/ /g, "\u00a0"))).toMatchObject({ total: 123456.78 }));
  it("ignores reminders, adverts and anyone posing as CRED", () => {
    expect(mail(CRED, "Your credit card bill is due on Jan 07, 2027: Pay now to maintain your credit score", bill())).toBeNull();
    expect(mail(CRED, "important updates to your Axis Bank credit card.", "x")).toBeNull();
    expect(mail("CRED protect@cred.club <offers@cred-club.example>", NEW_BILL, bill())).toBeNull();
  });
});

describe("payments", () => {
  it.each([
    [CRED, "your credit card bill payment was successful", "Your credit card payment was successful in 4.1 seconds Axis Bank •••• 7301 payment details amount paid ₹2,00,000.00 payment date Dec 19, 2026 credited to card Dec 19, 2026", "7301", 200000, "2026-12-19"],
    ["HSBC hsbc@hsbc.bank.in", "Confirmation: Credit card payment posted", "your payment of INR 525.81 for your HSBC Credit Card ending 7503 was successfully posted to your card account on 26-DEC-2026.", "7503", 525.81, "2026-12-26"],
    ["credit_cards@icici.bank.in", "Payment received on your ICICI Bank Credit Card.", "We have received payment of INR 753.00 on your ICICI Bank Credit Card account 5524 XXXX XXXX 7907 on 06-Dec-2026.", "7907", 753, "2026-12-06"],
    ["creditcard.alerts@indusind.com transactionalert@indusind.com", "Payment Confirmation on your IndusInd Bank Credit Card", "Thank you for your Payment of INR 3,300.00 towards your IndusInd Bank Credit Card ending 1234. Your payment is credited to your Credit Card account on 08/12/2026.", "1234", 3300, "2026-12-08"],
  ])("from %s", (from, subject, body, last4, amount, on) => {
    expect(mail(from, subject, body)).toMatchObject({ kind: "payment", last4, amount, on });
    expect(mail(from, subject, "We've changed how this email looks")).toBe("unread");
  });
  it("counts one payment once when both CRED and the bank confirm it", () => {
    const p = (id: string, source: string, amount: number, on: string): Payment => ({ kind: "payment", id, source, last4: "7503", amount, on });
    const cred = "protect@cred.club", bank = "hsbc@hsbc.bank.in";
    expect(mergePayments([p("a", cred, 500, "2026-12-27"), p("b", bank, 500, "2026-12-29")]).map((x) => x.id)).toEqual(["a"]);
    // Two real payments of the same size stay two.
    expect(mergePayments([p("a", cred, 500, "2026-12-19"), p("b", cred, 500, "2026-12-20")])).toHaveLength(2);
    expect(mergePayments([p("a", cred, 500, "2026-12-27"), p("b", bank, 500, "2026-12-27"), p("c", bank, 500, "2026-12-28")]).map((x) => x.id)).toEqual(["a", "c"]);
    // A bank can't confirm a payment days before it was made.
    expect(mergePayments([p("a", cred, 500, "2026-12-22"), p("b", bank, 500, "2026-12-19")])).toHaveLength(2);
    expect(mergePayments([p("a", cred, 500, "2026-12-22"), p("b", bank, 500, "2026-12-21")])).toHaveLength(1);
  });
});

describe("points", () => {
  const redeemed = (row: string) => `You have successfully redeemed your EDGE Reward Points for Customer ID XXXXX1122 at TravelEdge outlet. Below are the order details: Source Transaction Reference No. / Order Reference No. Outlet Name Date of Transaction Total Points Spent Total Points Balance ${row} You can also redeem your EDGE Reward points for: 1. 500+ products`;
  const EDGE = "EDGE REWARDS edgerewards@axis.bank.in", TRAVEL = "Axis Bank travel.edge@axis.bank.in";
  it("reads a redemption with the balance it left, in Indian time", () => {
    expect(mail(EDGE, "You have successfully redeemed your Axis eDGE Reward Points at TravelEdge !", redeemed("TECP1112223 / RN005300001 RTR Online 29-12-2026 01:46:32 50000.0 126868.0")))
      .toEqual({ kind: "redemption", id: "m1", account: "1122", ref: "TECP1112223", at: "2026-12-28T20:16:32.000Z", points: 50000, left: 126868 });
    expect(mail(EDGE, "You have successfully redeemed your Axis eDGE Reward Points !", redeemed("nothing here"))).toBe("unread");
    // No commas today. If Axis adds them, "1,26,868" must not be read as 1.
    expect(mail(EDGE, "You have successfully redeemed your points", redeemed("TE9 / RN1 RTR Online 29-12-2026 01:46:32 50,000.0 1,26,868.0"))).toMatchObject({ points: 50000, left: 126868 });
  });
  it("follows a transfer from started to done", () => {
    const body = "Your points conversion request for partner program The Postcard Sunshine Points on Axis Bank Travel EDGE has been successful. Conversion Details Conversion Reference No. TECP1112223 Partner Details";
    expect(mail(TRAVEL, "Conversion Successful", body)).toMatchObject({ kind: "conversion", ref: "TECP1112223", program: "The Postcard Sunshine Points", status: "done" });
    expect(mail(TRAVEL, "Conversion Initiated.", body)).toMatchObject({ status: "started" });
    for (const s of ["Conversion Failed", "Conversion Unsuccessful", "Your points conversion was not successful", "Conversion Rejected"]) expect(mail(TRAVEL, s, body)).toMatchObject({ status: "failed" });
    expect(mail(TRAVEL, "Conversion Successful", "done")).toBe("unread");
  });
});

describe("where a refund goes", () => {
  const amazon = (to: string) => `a refund for ₹259.00 has been processed for your Order # 1. Your refund is being credited as follows: ${to} If you paid for your order using Credit/Debit card or Net banking, it may take up to 5-7 business days.`;
  it("expects nothing on a card when Amazon pays its own gift balance", () => expect(refundToCards(amazon("GC: ₹259.00"), 259)).toEqual([]));
  it("finds the card, and only that card's share", () => {
    expect(refundToCards(amazon("MasterCard Credit Card [ending with 7301]: ₹1,200.50 GC: ₹59.00"), 1259.5)).toEqual([{ last4: "7301", amount: 1200.5 }]);
  });
  it("assumes some card when the shop doesn't say", () => expect(refundToCards("Your refund is on its way", 90)).toEqual([{ last4: null, amount: 90 }]));
});

it("reads dates however a bank writes them, and refuses impossible ones", () => {
  expect(["January 07, 2027", "Jan 7, 2027", "07-JAN-2027", "07/01/2027"].map(readDay)).toEqual(Array(4).fill("2027-01-07"));
  expect(["February 30, 2027", "07-XYZ-2027", "07/13/2027", "", "2027-01-07"].map(readDay)).toEqual(Array(5).fill(null));
});

it("only searches the senders it can read", () => expect(controlQuery(75)).toMatch(/^newer_than:75d \{from:protect@cred\.club /));
