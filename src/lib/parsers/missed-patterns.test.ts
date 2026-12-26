// Classes of silent miss found while adding HSBC Premier on 2026-10-31. The
// wording is real unless a test says it is inferred; the details are made up.

import { describe, it, expect } from "vitest";
import { parseHdfcTxn } from "@/lib/parsers/hdfc";
import { parseHsbcTxn } from "@/lib/parsers/hsbc";
import { genericSniff } from "@/lib/parsers/generic-sniffer";
import { parseTxnEmail, parseTxnEmailWithFallback } from "@/lib/parsers/registry";
import {
  buildUnlistedSenderQuery,
  findQuietCards,
  findUnlistedSenderCandidates,
  type SeenRow,
} from "@/lib/parsers/format-watch";

describe("a parser must never store a transaction with no card", () => {
  const body = (card: string) =>
    `HDFC BANK --> Dear Customer, Thank you for using your HDFC Bank Card ${card} for Rs. 6264.0 at IND*LinkedIn (PGSI) on 17-08-2026 13:46:23 . Authorization code: 098000 Please note that this transaction was conducted without OTP /PIN.`;

  it("reads the XX form of HDFC's card number", () => {
    expect(parseHdfcTxn("A charge just happened on your Credit Card without OTP", body("XX7402"))).toMatchObject({
      card_last4: "7402",
      amount_inr: 6264,
      txn_type: "debit",
    });
  });

  it("the registry refuses any parser result without a 4-digit card", () => {
    const out = parseTxnEmail("alerts@hdfcbank.net", "Alert", body("number hidden"));
    expect(out).toBeNull();
  });
});

describe("HSBC's older template in a foreign currency", () => {
  it("books the charge instead of dropping it", () => {
    const out = parseTxnEmailWithFallback(
      "hsbc@mail.hsbc.co.in",
      "You have used your HSBC Credit Card ending with 7604 for a purchase transaction",
      "your Credit card no ending with 7604, has been used for AED 200.00 for payment to DUBAI MALL on 01 May 2026 at 21:22.",
      "",
      new Set(["7604"]),
    );
    expect(out).toMatchObject({ card_last4: "7604", currency: "AED", amount_original: 200, amount_inr: 0, merchant_raw: "DUBAI MALL" });
    expect(out?.low_confidence).toBeUndefined();
  });
});

describe("the generic sniffer's amount", () => {
  it("reads 'Rs. 100' rather than a later figure like the available limit", () => {
    const out = genericSniff(
      "Alert",
      "Rs. 100.50 has been debited from your card ending 7503. Available limit INR 67415.00",
      "",
      new Set(["7503"]),
    );
    expect(out?.amount_inr).toBe(100.5);
  });
});

describe("mail the sync never fetches", () => {
  const banks = ["hsbc.bank.in", "hsbc.co.in", "axis.bank.in"];
  const known = new Set(["7503", "7301"]);
  const row = (raw_from: string, raw_subject: string, raw_body: string): SeenRow => ({
    gmail_message_id: "m",
    raw_from,
    raw_subject,
    raw_body,
  });

  it("flags a bank alert from a new domain, which is how HSBC's move went unnoticed", () => {
    const out = findUnlistedSenderCandidates(
      [row("hsbc@alerts.hsbcindia.com", "Card update", "Your HSBC Credit Card xx7503 was used at SHOP.")],
      known,
      banks,
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ sender: "hsbc@alerts.hsbcindia.com", matched_last4: "7503" });
  });

  it("flags a forward that lost HSBC as the sender", () => {
    const out = findUnlistedSenderCandidates(
      [row("family@example.com", "Fwd: Credit Card Transaction Alert", "your HSBC Credit Card xx7503 was used for a transaction of INR 100.00 at SHOP on 01/11/26.")],
      known,
      banks,
    );
    expect(out).toHaveLength(1);
  });

  it("flags an explicit alert subject even when the card number is unreadable", () => {
    const out = findUnlistedSenderCandidates(
      [row("alerts@newbank.example", "Credit Card Transaction Alert", "A charge happened.")],
      known,
      banks,
    );
    expect(out).toEqual([expect.objectContaining({ matched_last4: "unknown" })]);
  });

  it("ignores listed senders, which the ordinary watch already covers", () => {
    expect(findUnlistedSenderCandidates([row("hsbc@hsbc.bank.in", "Credit Card Transaction Alert", "xx7503")], known, banks)).toEqual([]);
  });

  it("ignores merchant receipts naming the card, OTPs and banker correspondence", () => {
    const rows = [
      row("store@shop.example", "Your order receipt", "Paid with Visa ending in 9999."),
      row("hsbc@alerts.hsbcindia.com", "Your HSBC Credit Card OTP", "A One-Time Password (OTP) has been generated for a transaction on your HSBC Credit Card ending with 7503."),
      row("family@example.com", "EXTERNAL: Request for Credit Limit Enhancement", "HSBC Premier card ending 7503"),
      row("banker@hsbcindia.com", "EXTERNAL: Re: Request for Credit Limit Enhancement", "card ending 7503"),
    ];
    expect(findUnlistedSenderCandidates(rows, known, banks)).toEqual([]);
  });

  it("builds a query that excludes listed senders and looks back a fixed window", () => {
    const q = buildUnlistedSenderQuery(banks, 21);
    expect(q).toContain("from:hsbc");
    expect(q).toContain("subject:fwd");
    expect(q).toContain("-from:hsbc.bank.in");
    expect(q).toContain("-from:axis.bank.in");
    expect(q).toContain("newer_than:21d");
  });
});

describe("a card that goes quiet", () => {
  const now = new Date("2026-12-01T12:00:00Z");
  const charge = (last4: string, day: string, txn_type: "debit" | "credit" = "debit") => ({
    card_last4: last4,
    txn_type,
    txn_at: `${day}T12:00:00Z`,
  });
  const regular = (last4: string, lastDay: string) => [
    charge(last4, "2026-09-01"),
    charge(last4, "2026-09-08"),
    charge(last4, "2026-09-15"),
    charge(last4, "2026-09-22"),
    charge(last4, lastDay),
  ];

  it("flags a regularly used card with no charge for far longer than its usual gap", () => {
    const out = findQuietCards(regular("7503", "2026-09-29"), ["7503"], now);
    expect(out).toEqual([{ last4: "7503", lastChargeAt: "2026-09-29T12:00:00Z", daysQuiet: 63, longestGapDays: 7 }]);
  });

  it("stays silent while the card is in use", () => {
    expect(findQuietCards(regular("7503", "2026-11-28"), ["7503"], now)).toEqual([]);
  });

  it("stays silent on a card used too rarely to judge", () => {
    expect(findQuietCards([charge("7604", "2026-09-01"), charge("7604", "2026-09-05")], ["7604"], now)).toEqual([]);
  });

  it("stays silent on a card that always has long gaps", () => {
    const lumpy = ["2026-05-01", "2026-06-15", "2026-07-30", "2026-09-15"].map((d) => charge("7907", d));
    expect(findQuietCards(lumpy, ["7907"], now)).toEqual([]);
  });

  it("doesn't let refunds count as the card being in use", () => {
    const out = findQuietCards([...regular("7503", "2026-09-29"), charge("7503", "2026-11-30", "credit")], ["7503"], now);
    expect(out).toHaveLength(1);
  });
});

describe("HSBC's old foreign wording on the strict parser", () => {
  it("still refuses a zero amount", () => {
    expect(parseHsbcTxn("x", "your Credit card no ending with 7604, has been used for AED 0.00 for payment to X on 01 May 2026 at 21:22.")).toBeNull();
  });
});
