// Parser regression tests.
//
// These use the REAL wording of emails from the user's inbox. This repo is
// public, so names, card endings, amounts and order numbers are made up. Every time a parser fails or misclassifies a real email, a test
// case for it goes here so we never regress.
//
// Convention: one describe() per bank, one it() per format variant.

import { describe, it, expect } from "vitest";
import { parseAxisTxn } from "@/lib/parsers/axis";
import { parseHdfcTxn } from "@/lib/parsers/hdfc";
import { parseIciciTxn } from "@/lib/parsers/icici";
import { parseHsbcTxn } from "@/lib/parsers/hsbc";
import { parseTxnEmail, parseTxnEmailWithFallback } from "@/lib/parsers/registry";
import { findUnrecognizedFormatCandidates } from "@/lib/parsers/format-watch";

// ─── AXIS ──────────────────────────────────────────────────────────────────
describe("parseAxisTxn", () => {
  it("parses standard INR debit", () => {
    const out = parseAxisTxn(
      "INR 108.35 spent on credit card no. XX7301",
      "Transaction Amount: INR 108.35    Merchant Name: PYU*BREWBAY    Axis Bank Credit Card No. XX7301    Date: 07-05-2026",
      ""
    );
    expect(out).toMatchObject({
      card_last4: "7301",
      amount_inr: 108.35,
      merchant_raw: "PYU*BREWBAY",
      txn_type: "debit",
    });
  });

  it("parses INR refund credit", () => {
    const out = parseAxisTxn(
      "INR 500 refund credited to credit card no. XX7301",
      "Transaction Amount: INR 500    Merchant Name: AMAZON.IN    Date: 02-04-2026",
      ""
    );
    expect(out?.txn_type).toBe("credit");
    expect(out?.amount_inr).toBe(500);
    expect(out?.card_last4).toBe("7301");
  });

  it("parses USD debit and prefers INR equivalent", () => {
    const out = parseAxisTxn(
      "USD 231.46 spent on credit card no. XX7301",
      "Transaction Amount: USD 231.46   Indian Rupee Equivalent: INR 19544.30   Merchant Name: APPLE.COM/BILL   Axis Bank Credit Card No. XX7301",
      ""
    );
    expect(out).toMatchObject({
      card_last4: "7301",
      amount_inr: 19544.30,
      currency: "USD",
      amount_original: 231.46,
      txn_type: "debit",
    });
  });

  it("parses USD without INR equivalent — amount_inr=0 (sentinel), original preserved", () => {
    const out = parseAxisTxn(
      "USD 50.00 spent on credit card no. XX7301",
      "Transaction Amount: USD 50.00 Merchant Name: SOMECORP",
      ""
    );
    expect(out?.currency).toBe("USD");
    expect(out?.amount_original).toBe(50);
    // Critical: NOT 50 (would be summed as ₹50 in INR totals → wrong).
    expect(out?.amount_inr).toBe(0);
  });

  it("parses IDR transaction (real sample) without confusing INR-shaped 'Available Limit' line", () => {
    // Real wording 01-Jan-2026.
    // Body has 'Available Limit: INR 104275.36' and 'Total Credit Limit: INR 1250000'
    // — these MUST NOT be picked up as the transaction amount.
    const out = parseAxisTxn(
      "IDR 13640518 spent on credit card no. XX7301",
      "Dear Arjun Dev Rana Mehra, Here's the summary of your Axis Bank Credit Card Transaction: " +
      "Transaction Amount: IDR 13640518    Merchant Name: SOFITEL BAL    Axis Bank Credit Card No. XX7301    " +
      "Date & Time: 01-01-2026, 17:27:43 IST    Available Limit*: INR 104275.36    Total Credit Limit*: INR 1250000",
      ""
    );
    expect(out).not.toBeNull();
    expect(out?.card_last4).toBe("7301");
    expect(out?.currency).toBe("IDR");
    expect(out?.amount_original).toBe(13640518);
    // The bug: pre-fix this was 13640518 (treated as INR → ₹1.4 crore in totals).
    expect(out?.amount_inr).toBe(0);
    expect(out?.merchant_raw).toBe("SOFITEL BAL");
    expect(out?.txn_type).toBe("debit");
  });

  it("parses a leading-decimal foreign amount instead of treating the available limit as spend", () => {
    const out = parseAxisTxn(
      "SGD .1 spent on credit card no. XX7301",
      "Transaction Amount: SGD .1 Merchant Name: UNIQLO CITY Axis Bank Credit Card No. XX7301 " +
      "Date & Time: 22-04-2026, 16:48:22 IST Available Limit*: INR 1163508.42 Total Credit Limit*: INR 1250000",
      ""
    );
    expect(out).toMatchObject({
      card_last4: "7301",
      currency: "SGD",
      amount_original: 0.1,
      amount_inr: 0,
      merchant_raw: "UNIQLO CITY",
      txn_type: "debit",
    });
  });

  it("does not fall through to the generic parser and capture Axis's available limit", () => {
    const out = parseTxnEmailWithFallback(
      "Axis Bank Alerts <alerts@axis.bank.in>",
      "SGD .1 spent on credit card no. XX7301",
      "Transaction Amount: SGD .1 Merchant Name: UNIQLO CITY Axis Bank Credit Card No. XX7301 " +
      "Available Limit*: INR 1163508.42 Total Credit Limit*: INR 1250000",
      "",
      new Set(["7301"])
    );
    expect(out).toMatchObject({ currency: "SGD", amount_original: 0.1, amount_inr: 0 });
    expect(out?.low_confidence).toBeUndefined();
  });

  it("uses Axis's explicit INR equivalent, never the available-credit field", () => {
    const out = parseAxisTxn(
      "SGD .10 spent on credit card no. XX7301",
      "Available Limit: INR 1163508.42 Transaction Amount: SGD .10 Indian Rupee Equivalent: INR 6.31 Merchant Name: UNIQLO CITY",
      ""
    );
    expect(out).toMatchObject({ currency: "SGD", amount_original: 0.1, amount_inr: 6.31, merchant_raw: "UNIQLO CITY" });
  });

  it.each(["SGD .", "SGD 0"])("rejects malformed or zero foreign amount %s instead of capturing an available limit", (amount) => {
    const out = parseTxnEmailWithFallback(
      "Axis Bank Alerts <alerts@axis.bank.in>",
      `${amount} spent on credit card no. XX7301`,
      `Transaction Amount: ${amount} Merchant Name: UNIQLO CITY Available Limit*: INR 1163508.42`,
      "",
      new Set(["7301"])
    );
    expect(out).toBeNull();
  });

  it("ignores non-transactional Axis emails", () => {
    expect(parseAxisTxn("KYC update required for your account", "Some marketing text", "")).toBeNull();
    expect(parseAxisTxn("Your statement is ready", "View your statement", "")).toBeNull();
  });

  it("does not get confused by INR-amount-shaped strings in marketing", () => {
    // "Get INR 500 cashback" should NOT be parsed as a transaction
    expect(parseAxisTxn("Get INR 500 cashback on your next purchase", "marketing body", "")).toBeNull();
  });

  it("parses the 2026-10 'generic alert' template (real sample, Aurikitchen ₹48720)", () => {
    // Real wording, 24-Oct-2026. Axis dropped the
    // amount/card from the subject entirely for this template, and the body
    // has no transactional verb — pre-fix this silently vanished (neither the
    // strict parser's subject regex nor the generic-sniffer fallback's verb
    // check could match it).
    const out = parseAxisTxn(
      "Transaction alert on Axis Bank Credit Card",
      "Dear Customer, Here's the summary of your Axis Bank Credit Card transaction: " +
      "Transaction amount (INR):  INR  48720 Merchant name: Aurikitchen " +
      "Axis Bank Credit Card No.: XX7301 Date and time: 24-10-2026 12:53:54 IST " +
      "Available limit (INR): 438917.65 Total credit limit (INR): 1250000",
      ""
    );
    expect(out).toMatchObject({
      card_last4: "7301",
      amount_inr: 48720,
      merchant_raw: "Aurikitchen",
      txn_type: "debit",
    });
  });

  it("never flips a generic-alert debit to credit just because 'refund' appears in ordinary footer boilerplate", () => {
    // boundary-prover finding (2026-10-31): an earlier version scanned the
    // WHOLE body for the word "refund" to guess txn_type on this template.
    // No refund/reversal sample has ever been observed on this template —
    // only debits — so a stray "for refund queries, contact..." footer line
    // (entirely plausible real bank boilerplate) would have silently flipped
    // a genuine debit to a credit. Must always be "debit" here.
    const out = parseAxisTxn(
      "Transaction alert on Axis Bank Credit Card",
      "Dear Customer, Here's the summary of your Axis Bank Credit Card transaction: " +
      "Transaction amount (INR): INR 1500 Merchant name: SOMESHOP " +
      "Axis Bank Credit Card No.: XX7301 Date and time: 24-10-2026 12:53:54 IST. " +
      "For refund and other queries, please contact customer care.",
      ""
    );
    expect(out?.txn_type).toBe("debit");
    expect(out?.amount_inr).toBe(1500);
  });

  it("does not capture a declined-transaction notice on the generic-alert subject", () => {
    // "Transaction declined for Transaction alert on Axis Bank Credit Card no.
    // XX7301" contains the generic-alert subject as a substring — must not
    // match, since no money actually moved.
    const out = parseAxisTxn(
      "Transaction declined for Transaction alert on Axis Bank Credit Card no. XX7301",
      "Please note that transaction attempt for INR 5342.75 on your Axis Bank Credit Card no. XX7301 has been declined due to security reasons.",
      ""
    );
    expect(out).toBeNull();
  });

  it("parses the 2022-2025 legacy 'using your card' template (real sample, PayU*Swiggy)", () => {
    // Real wording, 31-Aug-2025. 1444 of these in
    // one real inbox never parsed: "using" isn't a verb the generic sniffer
    // recognizes either.
    const out = parseAxisTxn(
      "Transaction alert on Axis Bank Credit Card no. XX7301",
      "31-08-2025 Dear Arjun Dev Rana Mehra, Thank you for using your credit card no. XX7301 for INR 671 at PayU*Swiggy on 31-08-2025 19:58:40 IST. The total credit limit across all your cards is INR 1250000.",
      ""
    );
    expect(out).toMatchObject({ card_last4: "7301", amount_inr: 671, merchant_raw: "PayU*Swiggy", txn_type: "debit" });
  });

  it("parses the legacy template's older 'using your Axis Bank Credit Card no.' wording variant", () => {
    const out = parseAxisTxn(
      "Transaction alert on Axis Bank Credit Card no. XX7108",
      "12-01-2024 Dear Arjun Dev Rana Mehra, Thank you for using your Axis Bank Credit Card no. XX7108 for INR 15274 at MAXLIFEINSU on 12-01-24 15:47:23. The total credit limit on your card is INR 1000000.",
      ""
    );
    expect(out).toMatchObject({ card_last4: "7108", amount_inr: 15274, merchant_raw: "MAXLIFEINSU", txn_type: "debit" });
  });

  it("parses the legacy template's reversal body as a separate credit, not a duplicate of its debit sibling", () => {
    // Real sample, 31-Aug-2025: Axis sent a "using your card" debit AND this
    // "has been reversed" email ~1 second apart for the SAME EXPLOREX TE
    // charge — a genuine reversal, not a duplicate notification, so both
    // must be recorded (net zero spend, full history preserved).
    const out = parseAxisTxn(
      "Transaction alert on Axis Bank Credit Card no. XX7301",
      "31-08-2025 Dear Arjun Dev Rana Mehra, Thank you for banking with us. We wish to inform you that the transaction of INR 1124 on Axis Bank Credit Card no. XX7301 on 31-08-25 00:13:08 IST at EXPLOREX TE has been reversed. If this transaction is not initiated by you, please call 18001035577.",
      ""
    );
    expect(out).toMatchObject({ card_last4: "7301", amount_inr: 1124, merchant_raw: "EXPLOREX TE", txn_type: "credit" });
  });

  it("parses a legacy reversal with no space between the card number and the following 'on' (real sample quirk)", () => {
    const out = parseAxisTxn(
      "Transaction alert on Axis Bank Credit Card no. XX7108",
      "21-08-2024 Dear Arjun Dev Rana Mehra, Thank you for banking with us. We wish to inform you that the transaction of USD 1 on Axis Bank Credit Card no. XX7108on 21-08-24 15:24:19 IST at FACEBOOK.CO has been reversed.",
      ""
    );
    expect(out).toMatchObject({ card_last4: "7108", currency: "USD", amount_original: 1, amount_inr: 0, merchant_raw: "FACEBOOK.CO", txn_type: "credit" });
  });

  it("does not capture a legacy-subject email whose body matches neither known shape", () => {
    const out = parseAxisTxn("Transaction alert on Axis Bank Credit Card no. XX7301", "Some entirely different body text.", "");
    expect(out).toBeNull();
  });

  it("routes the generic-alert template through the registry without needing the low-confidence fallback", () => {
    const out = parseTxnEmailWithFallback(
      "Axis Bank Alerts <alerts@axis.bank.in>",
      "Transaction alert on Axis Bank Credit Card",
      "Here's the summary of your Axis Bank Credit Card transaction: " +
      "Transaction amount (INR):  INR  31867 Merchant name: VERNOST MAR " +
      "Axis Bank Credit Card No.: XX7301 Date and time: 24-10-2026 06:29:04 IST",
      "",
      new Set(["7301"])
    );
    expect(out).toMatchObject({ card_last4: "7301", amount_inr: 31867, txn_type: "debit" });
    expect(out?.low_confidence).toBeUndefined();
  });
});

// ─── HDFC ──────────────────────────────────────────────────────────────────
describe("parseHdfcTxn", () => {
  it("parses new-format debit (2026+)", () => {
    const out = parseHdfcTxn(
      "Rs.380.00 debited via Credit Card **7402",
      "Rs.380.00 is debited from your HDFC Bank Credit Card ending 7402 towards RAZ*GoRally on 05 Feb, 2026 at 21:37:40.",
      ""
    );
    expect(out).toMatchObject({
      card_last4: "7402",
      amount_inr: 380,
      merchant_raw: "RAZ*GoRally",
      txn_type: "debit",
    });
  });

  it("parses V3 InstaAlerts format (May 2026+, 'has been debited')", () => {
    // Real wording
    const out = parseHdfcTxn(
      "A payment was made using your Credit Card",
      "Dear Customer, Greetings from HDFC Bank. We would like to inform you that Rs. 8746.35 has been debited from your HDFC Bank Credit Card ending 7402 towards ASSPL on 08 May, 2026 at 08:27:30.",
      ""
    );
    expect(out).toMatchObject({
      card_last4: "7402",
      amount_inr: 8746.35,
      merchant_raw: "ASSPL",
      txn_type: "debit",
    });
    expect(out?.txn_at.getFullYear()).toBe(2026);
    expect(out?.txn_at.getMonth()).toBe(4); // May
    expect(out?.txn_at.getDate()).toBe(8);
  });

  it("parses V3 even when subject is the cryptic 'A payment was made'", () => {
    // Critical regression: V2 used to gate on subject regex. V3 doesn't match
    // V2 subject regex but body should still parse fine.
    const out = parseHdfcTxn(
      "A payment was made using your Credit Card",
      "Rs. 1234.56 has been debited from your HDFC Bank Credit Card ending 7402 towards SOME*MERCHANT on 8 May 2026 at 09:00:00.",
      ""
    );
    expect(out?.amount_inr).toBe(1234.56);
    expect(out?.merchant_raw).toBe("SOME*MERCHANT");
  });

  it("parses old-format debit (pre-2024)", () => {
    const out = parseHdfcTxn(
      "Alert : Update on your HDFC Bank Credit Card",
      "Thank you for using your HDFC Bank Credit Card ending 7402 for Rs 4317.60 at PAYPAL *STANSTEDEXP on 27-08-2023 17:10:44.",
      ""
    );
    expect(out).toMatchObject({
      card_last4: "7402",
      amount_inr: 4317.60,
      merchant_raw: "PAYPAL *STANSTEDEXP",
      txn_type: "debit",
    });
  });

  it("parses old-format refund credit", () => {
    const out = parseHdfcTxn(
      "Alert : Update on your HDFC Bank Credit Card",
      "a refund for Rs 2284.15, from Bolt is credited to your HDFC Bank Credit Card ending 7402 on 27-08-2023 21:54:29.",
      ""
    );
    expect(out).toMatchObject({
      card_last4: "7402",
      amount_inr: 2284.15,
      merchant_raw: "Bolt",
      txn_type: "credit",
    });
  });

  it("parses new-format reversal", () => {
    const out = parseHdfcTxn(
      "Transaction reversal initiated",
      "Transaction reversal of Rs.76.43 has been initiated to your HDFC Bank Credit Card ending 7402. From Merchant:A Grab Booking",
      ""
    );
    expect(out).toMatchObject({
      card_last4: "7402",
      amount_inr: 76.43,
      txn_type: "credit",
    });
  });

  it("ignores HDFC marketing/promo emails", () => {
    expect(parseHdfcTxn("🛍️ Amazon Sale + HDFC Bank Offer", "Shop now and save big", "")).toBeNull();
    expect(parseHdfcTxn("Your monthly e-statement is ready", "Click to view", "")).toBeNull();
  });

  it("parses amount with comma thousands separator", () => {
    const out = parseHdfcTxn(
      "Rs.1,25,000.00 debited via Credit Card **7402",
      "Rs.1,25,000.00 is debited from your HDFC Bank Credit Card ending 7402 towards SOMETHING on 01 Jan, 2026 at 12:00:00.",
      ""
    );
    expect(out?.amount_inr).toBe(125000);
  });
});

// ─── ICICI ─────────────────────────────────────────────────────────────────
describe("parseIciciTxn", () => {
  it("parses standard debit with merchant", () => {
    const out = parseIciciTxn(
      "Transaction alert for your ICICI Bank Credit Card",
      "Your ICICI Bank Credit Card XX7907 has been used for a transaction of INR 6500.00 on Apr 06, 2026 at 10:35:11. Info: REWARD 360 GLOBAL SERV.",
      ""
    );
    expect(out).toMatchObject({
      card_last4: "7907",
      amount_inr: 6500,
      merchant_raw: "REWARD 360 GLOBAL SERV",
      txn_type: "debit",
    });
    expect(out?.txn_at.getFullYear()).toBe(2026);
    expect(out?.txn_at.getMonth()).toBe(3); // April = month index 3
  });

  it("parses credit/reversal with date capture", () => {
    const out = parseIciciTxn(
      "Transaction alert",
      "INR 500.00 has been reversed to your ICICI Bank Credit Card XX7907 on Apr 06, 2026 at 10:35:11",
      ""
    );
    expect(out).toMatchObject({
      card_last4: "7907",
      amount_inr: 500,
      txn_type: "credit",
    });
    // Critical regression: previous version dropped the date and used today.
    expect(out?.txn_at.getFullYear()).toBe(2026);
    expect(out?.txn_at.getMonth()).toBe(3); // April
    expect(out?.txn_at.getDate()).toBe(6);
  });
});

// ─── HSBC ──────────────────────────────────────────────────────────────────
describe("parseHsbcTxn", () => {
  it("parses standard debit", () => {
    const out = parseHsbcTxn(
      "You have used your HSBC Credit Card",
      "your Credit card no ending with 7604,has been used for INR 1086.40 for payment to ETERNAL LIMITED on 01 May 2026 at 21:22.",
      ""
    );
    expect(out).toMatchObject({
      card_last4: "7604",
      amount_inr: 1086.40,
      merchant_raw: "ETERNAL LIMITED",
      txn_type: "debit",
    });
    expect(out?.txn_at.getFullYear()).toBe(2026);
    expect(out?.txn_at.getMonth()).toBe(4); // May
  });

  it("ignores HSBC marketing emails", () => {
    expect(parseHsbcTxn(
      "Enjoy zero processing fees on EMI bookings",
      "marketing body",
      ""
    )).toBeNull();
  });

  it("parses refund/credit (new in V2)", () => {
    const out = parseHsbcTxn(
      "Refund processed",
      "INR 250.50 has been credited to your Credit card no ending with 7604 on 02 May 2026 at 10:00.",
      ""
    );
    expect(out).toMatchObject({
      card_last4: "7604",
      amount_inr: 250.50,
      txn_type: "credit",
    });
    expect(out?.txn_at.getFullYear()).toBe(2026);
    expect(out?.txn_at.getMonth()).toBe(4); // May
  });
});

// ─── FOREIGN-CURRENCY GUARDS ─────────────────────────────────────────────
// HDFC/ICICI/HSBC parsers are hardcoded for INR amounts. If a foreign-
// currency txn arrives via one of these senders (rare but possible —
// e.g. HDFC sends a USD alert), the specific parser MUST return null so
// the registry's parseTxnEmailWithFallback hands it off to the generic
// sniffer (which uses lib/currency.ts and tags the currency correctly).
describe("foreign-currency guards on bank-specific parsers", () => {
  it("HDFC parser returns null for a USD body", () => {
    const out = parseHdfcTxn(
      "A payment was made using your Credit Card",
      "USD 50.00 has been debited from your HDFC Bank Credit Card ending 7402 towards APPLE.COM on 08 May, 2026 at 08:27:30.",
      "",
    );
    expect(out).toBeNull();
  });

  it("ICICI parser returns null for an EUR body", () => {
    const out = parseIciciTxn(
      "Transaction alert",
      "Your ICICI Bank Credit Card XX7907 has been used for a transaction of EUR 50.00 on Apr 06, 2026 at 10:35:11.",
      "",
    );
    expect(out).toBeNull();
  });

  it("HSBC parser books an AED body itself, since the sniffer finds no verb in it", () => {
    const out = parseHsbcTxn(
      "You have used your HSBC Credit Card",
      "your Credit card no ending with 7604, has been used for AED 200.00 for payment to DUBAI MALL on 01 May 2026 at 21:22.",
      "",
    );
    expect(out).toMatchObject({ currency: "AED", amount_original: 200, amount_inr: 0 });
  });

  it("HDFC parser still works for INR (regression check on the guard)", () => {
    const out = parseHdfcTxn(
      "A payment was made using your Credit Card",
      "Rs. 8746.35 has been debited from your HDFC Bank Credit Card ending 7402 towards ASSPL on 08 May, 2026 at 08:27:30.",
      "",
    );
    expect(out?.amount_inr).toBe(8746.35);
  });
});

// ─── REGISTRY (sender → parser routing) ────────────────────────────────────
describe("parseTxnEmail", () => {
  it("routes axis.bank.in to Axis parser", () => {
    const out = parseTxnEmail(
      "Axis Bank Alerts <alerts@axis.bank.in>",
      "INR 100 spent on credit card no. XX7301",
      "Transaction Amount: INR 100 Merchant Name: TEST",
      ""
    );
    expect(out?.card_last4).toBe("7301");
  });

  it("routes hdfcbank.bank.in (V3 InstaAlerts) to HDFC parser", () => {
    const out = parseTxnEmail(
      "HDFC Bank InstaAlerts <alerts@hdfcbank.bank.in>",
      "A payment was made using your Credit Card",
      "Rs. 8746.35 has been debited from your HDFC Bank Credit Card ending 7402 towards ASSPL on 08 May, 2026 at 08:27:30.",
      ""
    );
    expect(out?.card_last4).toBe("7402");
    expect(out?.amount_inr).toBe(8746.35);
  });

  it("routes icici.bank.in (new 2025+ domain) to ICICI parser", () => {
    const out = parseTxnEmail(
      "ICICI Bank <credit_cards@icici.bank.in>",
      "Transaction alert for your ICICI Bank Credit Card",
      "Dear Customer, Your ICICI Bank Credit Card XX7907 has been used for a transaction of INR 482.50 on Jun 27, 2026 at 10:59:29. Info: BOOK MY SHOW SMART G.",
      ""
    );
    expect(out?.card_last4).toBe("7907");
    expect(out?.amount_inr).toBe(482.5);
    expect(out?.merchant_raw).toBe("BOOK MY SHOW SMART G");
  });

  it("routes custcomm.hsbc.co.in to HSBC parser", () => {
    const out = parseTxnEmail(
      "HSBC Credit Cards <noreply@custcomm.hsbc.co.in>",
      "Subject",
      "your Credit card no ending with 7604,has been used for INR 100 for payment to TEST on 01 Jan 2026 at 12:00.",
      ""
    );
    expect(out?.card_last4).toBe("7604");
  });

  it("returns null for unknown sender", () => {
    const out = parseTxnEmail("noreply@randombank.com", "INR 100 spent", "body", "");
    expect(out).toBeNull();
  });
});

// ─── FORMAT WATCH ────────────────────────────────────────────────────────────
describe("findUnrecognizedFormatCandidates", () => {
  const BANK_DOMAINS = ["axis.bank.in", "axisbank.com", "hdfcbank.bank.in", "icici.bank.in", "hsbc.co.in"];

  it("flags a known-bank email mentioning the user's own card number, even with no transactional verb", () => {
    // The actual bug this exists to catch: the 2026-10 Axis "generic alert"
    // template has no verb at all, so the generic sniffer (which requires
    // one) would stay silent. This check must not.
    const out = findUnrecognizedFormatCandidates(
      [{
        gmail_message_id: "m1",
        raw_from: "alerts@axis.bank.in",
        raw_subject: "Transaction alert on Axis Bank Credit Card",
        raw_body: "Transaction amount (INR): INR 48720 Merchant name: Aurikitchen Axis Bank Credit Card No.: XX7301",
      }],
      new Set(["7301"]),
      BANK_DOMAINS
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ gmail_message_id: "m1", matched_last4: "7301" });
  });

  it("ignores emails from senders outside the known bank domains", () => {
    const out = findUnrecognizedFormatCandidates(
      [{ gmail_message_id: "m1", raw_from: "deals@randomshop.com", raw_subject: "Your card ending 7301 gets 10% off", raw_body: "" }],
      new Set(["7301"]),
      BANK_DOMAINS
    );
    expect(out).toHaveLength(0);
  });

  it("ignores a known-bank email that doesn't mention any card the user actually has", () => {
    const out = findUnrecognizedFormatCandidates(
      [{ gmail_message_id: "m1", raw_from: "alerts@axis.bank.in", raw_subject: "Your statement is ready", raw_body: "View your statement for card ending 9999" }],
      new Set(["7301"]),           // 9999 is not a card this user has
      BANK_DOMAINS
    );
    expect(out).toHaveLength(0);
  });

  it("matches the second card number when the first mentioned one isn't the user's", () => {
    const out = findUnrecognizedFormatCandidates(
      [{ gmail_message_id: "m1", raw_from: "alerts@axis.bank.in", raw_subject: "s", raw_body: "ending 9999 and also card no. 7301" }],
      new Set(["7301"]),
      BANK_DOMAINS
    );
    expect(out).toHaveLength(1);
  });
});
