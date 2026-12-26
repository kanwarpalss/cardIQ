import { describe, expect, it } from "vitest";
import { parseTxnEmail, parseTxnEmailWithFallback } from "./registry";
import { BANK_EMAIL_SENDERS } from "../cards/registry";

describe("real all-card coverage gaps, 31 October 2026", () => {
  it("keeps the actual HSBC and legacy Citi senders in live discovery", () => {
    expect(BANK_EMAIL_SENDERS).toContain("hsbc.bank.in");
    expect(BANK_EMAIL_SENDERS).toContain("citicorp.com");
  });

  it.each(["Rs 738.00", "SGD 1.65"])("reads the older ICICI amount field %s", (amount) => {
    const result = parseTxnEmail("credit_cards@icicibank.com", "Transaction alert for your ICICI Bank credit card",
      `Your ICICI Bank Credit Card XX7016 has been used for a transaction of ${amount} on October 16, 2022; 03:32:17. Info: BUS/MRT. The Available Credit Limit is INR 1032846.52.`);
    expect(result).toMatchObject({ card_last4: "7016", amount_inr: amount.startsWith("Rs") ? 738 : 0 });
    if (amount.startsWith("SGD")) expect(result).toMatchObject({ currency: "SGD", amount_original: 1.65 });
  });
  it("reads HDFC's noticed-transaction alert for the current Swiggy card", () => {
    expect(parseTxnEmail("alerts@hdfcbank.bank.in", "We noticed a transaction on your Credit Card",
      "Thank you for using your HDFC Bank Credit Card ending in 7806 .You made a transaction of Rs. 587.00 at RAZ*Swiggy on 16-06-2026 18:21:22 . Authorization code: 044000 Important Note: If you did not do this transaction, please act immediately."))
      .toMatchObject({ card_last4: "7806", amount_inr: 587, merchant_raw: "RAZ*Swiggy", txn_type: "debit" });
  });

  it.each(["is reversed", "has been reversed"])("reads HDFC's old %s credit", (verb) => {
    expect(parseTxnEmail("alerts@hdfcbank.net", "Alert : Update on your HDFC Bank Credit Card",
      `We note that a transaction for Rs 2.00, on your HDFC Bank Credit Card ending 0245 at UBER INDIA SYSTEMS PRI on 06-03-2022 22:52:22 ${verb}.`))
      .toMatchObject({ card_last4: "0245", amount_inr: 2, merchant_raw: "UBER INDIA SYSTEMS PRI", txn_type: "credit" });
  });

  it("reads HDFC's archived RsA/endingA refund fields", () => {
    expect(parseTxnEmail("alerts@hdfcbank.net", "Alert : Update on your HDFC Bank Credit Card",
      "We note that a refund for RsA 98.34, from Amazon Prime is credited to your HDFC Bank Credit Card endingA 7619 on 08-01-2023 14:34:31."))
      .toMatchObject({ card_last4: "7619", amount_inr: 98.34, merchant_raw: "Amazon Prime", txn_type: "credit" });
  });

  it("reads ICICI's older full-month date followed by a semicolon", () => {
    expect(parseTxnEmail("credit_cards@icicibank.com", "Transaction alert for your ICICI Bank credit card",
      "Your ICICI Bank Credit Card XX7016 has been used for a transaction of INR 1,754.00 on December 26, 2021; 14:23:43. Info: MARKS AND SPENCER. The Available Credit Limit on your card is INR 10,64,392.00."))
      .toMatchObject({ card_last4: "7016", amount_inr: 1754, merchant_raw: "MARKS AND SPENCER", txn_type: "debit" });
  });

  it("reads HSBC's real new-domain alert without using the available limit", () => {
    expect(parseTxnEmail("HSBC <hsbc@hsbc.bank.in>", "Credit Card Transaction Alert",
      "We’re writing to confirm that your HSBC Credit Card xx7604 was used for a transaction of INR 8860.00 at EAZYDINER PRIVATE LI on 21/09/26. Available limit: INR 1472340.00 Amount due: INR 8860.00"))
      .toMatchObject({ card_last4: "7604", amount_inr: 8860, merchant_raw: "EAZYDINER PRIVATE LI", txn_type: "debit" });
  });

  it.each([
    ["Rs 1,538.60 was spent on your Credit Card 4304XXXXXXXX7705 on 25-JUL-17 at CITRUS PAY JAZZCINEM. Save while you spend with over 5000 offers", "7705", 1538.60, "CITRUS PAY JAZZCINEM"],
    ["Rs. 983.00 spent on card 7206 on 07-JUN-24 at Swiggy. Limit available=Rs. 209,463.70.", "7206", 983, "Swiggy"],
    ["Rs.116.00 was spent on your Citi Credit Card ending 4304XXXXXXXX7705 on 25-AUG-17 at EMBAR SUPER STORE. Your available credit limit now is Rs.128415.75.", "7705", 116, "EMBAR SUPER STORE"],
    ["11,746.00 INR was spent on your Credit Card 4304XXXXXXXX7705 on 26-JUL-17 at SRILANKAN AIRLINES L.Final FX rates and charges are applicable.", "7705", 11746, "SRILANKAN AIRLINES L"],
  ])("reads Citi purchase %s", (body, last4, amount, merchant) => {
    expect(parseTxnEmail("CitiAlert.India@citicorp.com", "Transaction confirmation on your Citibank credit card", String(body)))
      .toMatchObject({ card_last4: last4, amount_inr: amount, merchant_raw: merchant, txn_type: "debit" });
  });

  it("reads Citi's merchant refund with the actual card suffix", () => {
    expect(parseTxnEmail("CitiAlert.India@citicorp.com", "Credit Transaction on your Citibank credit card",
      "Credit of Rs.2184.00 received from CITRUS PAY GO AIR has been processed on your Credit Card ************7705 on 25/09/17."))
      .toMatchObject({ card_last4: "7705", amount_inr: 2184, merchant_raw: "CITRUS PAY GO AIR", txn_type: "credit" });
  });

  it("keeps a Citi foreign cancellation as a separate foreign credit", () => {
    expect(parseTxnEmail("CitiAlert.India@citicorp.com", "Cancellation of transaction on your Citibank credit card",
      "Transaction of 74.50TRY on your Citi Credit Card ending 4304XXXXXXXX7705 on 25-DEC-17 at BTA CAFE INN DOM has been cancelled. Available credit limit is Rs.101,748.63."))
      .toMatchObject({ card_last4: "7705", currency: "TRY", amount_original: 74.5, amount_inr: 0, merchant_raw: "BTA CAFE INN DOM", txn_type: "credit" });
  });

  it("reads a Citi provisional credit as a dated credit, not the disputed debit", () => {
    expect(parseTxnEmail("CitiAlert.India@citicorp.com", "Provisional credit to your Citibank credit card",
      "Rs.178.00 has been provisionally credited to Credit Card no ************0724 on 15/10/20 for disputed transaction at CR-I2010000004-AMAZON STA. Please note the final credit or reversal of this provisional credit will be based on the investigation."))
      .toMatchObject({ card_last4: "0724", amount_inr: 178, txn_type: "credit" });
  });

  it.each([
    ["Trnx of 1,410.00LKR on card 4304XXXXXXXX7705 on 30-JUL-19 at CARGILLS FC COL 2 is cancelled.FX charges as per TnC.", "LKR", 1410, 0],
    ["Transaction of Rs. 27.84 on your Citi Card ending 4304XXXXXXXX7705 on 04-NOV-19 at DC FOODS is cancelled. Available credit limit is Rs.108392.48", undefined, undefined, 27.84],
  ])("reads the shorter Citi cancellation %s", (body, currency, original, inr) => {
    expect(parseTxnEmail("CitiAlert.India@citicorp.com", "Cancellation of transaction on your Citibank credit card", body as string))
      .toMatchObject({ card_last4: "7705", txn_type: "credit", amount_inr: inr, ...(currency ? { currency, amount_original: original } : {}) });
  });

  it.each(["", "9�55.00", "9,,55.00", "0.00", "-983.00", "955.001", "9".repeat(400)])("rejects an uncertain Citi amount %s", (amount) => {
    expect(parseTxnEmailWithFallback("CitiAlert.India@citicorp.com", "Transaction confirmation on your Citibank credit card",
      `Rs. ${amount} spent on card 7206 on 07-JUN-24 at Swiggy. Limit available=Rs.209463.70`, "", new Set(["7206"]))).toBeNull();
  });

  it.each([
    ["CitiAlert - Credit Balance Refund", "Your Citi Credit Card account ending 7206 has a credit balance of INR 7640.00. Please add your bank account for us to initiate refund."],
    ["Credit Alert regarding your Citi Credit Card", "Credit of Rs. 668.00 received on your Citi credit card ending 7206 has been adjusted against your total outstanding. Revised total due= Rs.0.00."],
    ["Transaction declined", "Your transaction of INR 587 on Credit Card XX7806 was declined."],
  ])("does not invent spend from %s", (subject, body) => {
    expect(parseTxnEmailWithFallback("CitiAlert.India@citicorp.com", subject, body, "", new Set(["7206", "7806"]))).toBeNull();
  });
});

describe("new parser branches reject unsafe fields", () => {
  const known = new Set(["7806", "7604", "7206"]);
  it.each(["0.00", "9".repeat(400)])("rejects invalid HDFC noticed amount %s", (amount) => {
    expect(parseTxnEmailWithFallback("alerts@hdfcbank.bank.in", "We noticed a transaction on your Credit Card",
      `Your HDFC Bank Credit Card ending in 7806 .You made a transaction of Rs. ${amount} at RAZ*Swiggy on 16-06-2026 18:21:22 . Authorization code: 044000`, "", known)).toBeNull();
  });
  it.each(["31/02/26", "21/13/26"])("rejects impossible HSBC date %s", (date) => {
    expect(parseTxnEmailWithFallback("hsbc@hsbc.bank.in", "Credit Card Transaction Alert",
      `Your HSBC Credit Card xx7604 was used for a transaction of INR 8860.00 at EAZYDINER PRIVATE LI on ${date}.`, "", known)).toBeNull();
  });
  it("reads HSBC without a currency separator and preserves its historical date", () => {
    const parsed = parseTxnEmail("hsbc@hsbc.bank.in", "Credit Card Transaction Alert", "Your HSBC Credit Card xx7604 was used for a transaction of INR8860.00 at EAZYDINER PRIVATE LI on 21/09/26.");
    expect(parsed?.amount_inr).toBe(8860);
    expect(parsed?.txn_at.toISOString()).toBe("2026-09-21T06:30:00.000Z");
  });
  it("rejects a Citi alert explicitly stating this transaction was declined", () => {
    expect(parseTxnEmailWithFallback("CitiAlert.India@citicorp.com", "Transaction confirmation on your Citibank credit card", "Rs.983.00 spent on card 7206 on 07-JUN-24 at Swiggy. This transaction was declined and no amount was spent.", "", known)).toBeNull();
  });
});
