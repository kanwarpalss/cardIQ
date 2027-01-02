import { describe, expect, it } from "vitest";
import { findUnrecognizedFormatCandidates, type SeenRow } from "./format-watch";

const base: SeenRow = { gmail_message_id: "test", raw_from: "alerts@hdfcbank.bank.in", raw_subject: "We noticed a transaction on your Credit Card", raw_body: "Credit Card ending in 7806 .You made a transaction of Rs.587.00 at Swiggy." };
const banks = ["hdfcbank.bank.in", "hsbc.bank.in", "citicorp.com"];
const known = new Set(["7806"]);
describe("format watch catches gaps independently of parsing", () => {
  it("detects the real HDFC ending-in wording the parser missed", () => {
    expect(findUnrecognizedFormatCandidates([base], known, banks)).toHaveLength(1);
  });
  it("keeps an explicit bank transaction alert even if the card field is damaged", () => {
    expect(findUnrecognizedFormatCandidates([{ ...base, raw_body: "A new bank template with an unreadable card field" }], known, banks))
      .toMatchObject([{ matched_last4: "unknown" }]);
  });
  it("keeps an explicit HSBC alert for a card not yet registered", () => {
    expect(findUnrecognizedFormatCandidates([{ ...base, raw_from: "hsbc@hsbc.bank.in", raw_subject: "Credit Card Transaction Alert", raw_body: "Credit Card xx7604 was used for INR 8860" }], known, banks)).toHaveLength(1);
  });
  it("never hides a real Citi alert behind its marketing footer", () => {
    expect(findUnrecognizedFormatCandidates([{ ...base, raw_from: "CitiAlert.India@citicorp.com", raw_subject: "Transaction confirmation on your Citibank credit card", raw_body: "Card 4304XXXXXXXX7705. Click here. Special offer. Unsubscribe." }], known, banks)).toHaveLength(1);
  });
  it("excludes an ordinary HDFC newsletter using the extracted local part", () => {
    expect(findUnrecognizedFormatCandidates([{ ...base, raw_from: "HDFC <information@hdfcbank.bank.in>", raw_subject: "A privilege update", raw_body: "Your credit card ending 7806" }], known, banks)).toHaveLength(0);
  });
  it("ignores a bill payment IndusInd confirms, but not a payment made with the card", () => {
    const ind = { ...base, raw_from: "transactionalert@indusind.com" }, inList = [...banks, "indusind.com"];
    const paid = { ...ind, raw_subject: "Payment Confirmation on your IndusInd Bank Credit Card", raw_body: "Thank you for your Payment of INR 3,300.00 towards your IndusInd Bank Credit Card ending 7806." };
    expect(findUnrecognizedFormatCandidates([paid], known, inList)).toHaveLength(0);
    expect(findUnrecognizedFormatCandidates([{ ...ind, raw_subject: "Payment made on your IndusInd Bank Credit Card", raw_body: "Your card ending 7806 was used for INR 500 at a new kind of shop" }], known, inList)).toHaveLength(1);
  });
  it("ignores the card-added-to-a-phone notice, but not a real charge that mentions Apple Pay", () => {
    const notice = { ...base, raw_subject: "Your Axis Bank Credit Card is ready for Apple Pay", raw_body: "Credit Card ending in 7806 is ready for Apple Pay" };
    expect(findUnrecognizedFormatCandidates([notice], known, banks)).toHaveLength(0);
    expect(findUnrecognizedFormatCandidates([{ ...base, raw_subject: "Payment made with Apple Pay", raw_body: "Credit Card ending in 7806 used for Rs. 500" }], known, banks)).toHaveLength(1);
  });
});
