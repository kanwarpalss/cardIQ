import { describe, expect, it } from "vitest";
import { BANK_EMAIL_SENDERS } from "../cards/registry";
import { parseIndusindTxn } from "./indusind";
import { parseTxnEmail, parseTxnEmailWithFallback } from "./registry";

const SENDER = '"creditcard.alerts@indusind.com" <transactionalert@indusind.com>';
const SUBJECT = "Transaction Alert - IndusInd Bank Credit Card";
const alert = (o: { amount?: string; when?: string; status?: string } = {}) =>
  `IndusInd Bank The transaction on your IndusInd Bank Credit Card ending 1234 for INR ${o.amount ?? "1,240.00"} on ${o.when ?? "05-10-2026 08:15:30 pm"} at Eazydiner is ${o.status ?? "Approved"}. Available Limit: INR 98,760.00. In case you have not authorized this transaction, you can block your Credit Card instantly by sending SMS BLOCK 1234 to 5676757 from your registered mobile number.`;
const PAYMENT = "IndusInd Bank Thank you for your Payment of INR 3,300.00 towards your IndusInd Bank Credit Card ending 1234. Your payment is credited to your Credit Card account on 28/12/2026.";

describe("IndusInd card alerts", () => {
  it("reads the card, amount, merchant and Indian time", () => {
    const t = parseTxnEmail(SENDER, SUBJECT, alert())!;
    expect(t).toMatchObject({ card_last4: "1234", amount_inr: 1240, merchant_raw: "Eazydiner", txn_type: "debit" });
    expect(t.txn_at.toISOString()).toBe("2026-10-05T14:45:30.000Z");
  });

  it("never mistakes the available limit for the amount", () => {
    expect(parseIndusindTxn(SUBJECT, alert({ amount: "91.00" }))?.amount_inr).toBe(91);
  });

  it("reads midnight and noon correctly", () => {
    expect(parseIndusindTxn(SUBJECT, alert({ when: "01-01-2027 12:05:00 am" }))?.txn_at.toISOString()).toBe("2026-12-31T18:35:00.000Z");
    expect(parseIndusindTxn(SUBJECT, alert({ when: "01-01-2027 12:05:00 pm" }))?.txn_at.toISOString()).toBe("2027-01-01T06:35:00.000Z");
  });

  it.each([
    ["declined", alert({ status: "Declined" })],
    ["a zero amount", alert({ amount: "0.00" })],
    ["an impossible date", alert({ when: "31-02-2026 10:00:12 pm" })],
    ["paying the bill", PAYMENT],
  ])("is not a charge: %s", (_name, body) => {
    expect(parseTxnEmail(SENDER, SUBJECT, body)).toBeNull();
    // The loose fallback would read a bill payment as a refund.
    expect(parseTxnEmailWithFallback(SENDER, SUBJECT, body, "", new Set(["1234"]))).toBeNull();
  });

  it("is searched by the sync, without the bank's marketing addresses", () => {
    expect(BANK_EMAIL_SENDERS).toContain("transactionalert@indusind.com");
    expect(BANK_EMAIL_SENDERS).not.toContain("indusind.com");
  });
});
