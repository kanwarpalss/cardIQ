import { describe, it, expect, vi } from "vitest";
import { parseIkeaPdf, isIkeaSender } from "./ikea";
import { findPdfAttachments, parseOrderFromPdfs } from "../../gmail/pdf";

// ── Real extracted-text fixtures ─────────────────────────────────────────────
// Captured from KP's actual IKEA PDF invoices on 2026-07-15 (billing/shipping
// address blocks removed; order numbers and prices are made up but still add up).
// IKEA India emits three invoice layouts; one fixture per format, plus a refund.

// Format A — modern GST invoice (TaxInvoice / ReceiptVoucher). Two items, no
// discount column.
const FORMAT_A_SIMPLE = `Original for Recipient Tax Invoice SELLER: IKEA India Pvt Ltd GSTIN: 27AADCI3006N1ZK Document information: Order No: 220000013 Transaction date: 17/08/2025 Place of supply: Karnataka (29) Articles: # HSN/ SAC Item No. Description Quantity/ UoM Tax rate Unit price incl. tax Amount Total amount 1 69120010 504.571.53 GLADELIG mug 37 cl grey AP 2 EA IGST 12 % 309.00 618.00 618.00 2 69120010 705.814.63 GLADELIG mug 30 cl grey AP 2 EA IGST 12 % 259.00 518.00 518.00 Total: 1,136.00 INR Payment type VISA_CREDIT`;

// Format A — with per-line IKEA Family Savings discounts (the case that broke
// the first name-cleaner). Seven items; note GRADVIS + FEJKA discount rows.
const FORMAT_A_DISCOUNTS = `Original for Recipient Tax Invoice SELLER: IKEA India Pvt Ltd Document information: Order No: 220000014 Place of supply: Karnataka (29) Articles: # HSN/ SAC Item No. Description Quantity/ UoM Tax rate Unit price incl. tax Amount Discount Total amount 1 94032010 404.885.03 HYLLIS shelv ut 40x27x183 in/outdoor AP 1 EA IGST 18 % 3,090.00 3,090.00 3,090.00 2 94036000 305.086.53 BILLY bookcs 80x28x202 brown walnut effect AP 1 EA IGST 18 % 9,190.00 9,190.00 9,190.00 3 94039100 405.086.76 OXBERG door 40x97 brown walnut effect AP 2 EA IGST 18 % 2,250.00 4,500.00 4,500.00 4 67029090 204.523.69 FEJKA N artifi pttd plant 15 in/out eucal AP IKEA Family Savings: -200.00 1 EA IGST 18 % 1,540.00 1,540.00 -200.00 1,340.00 5 67021010 205.197.65 FEJKA N art ptplwpot 6cm 3p in/out Succulent 3p AP IKEA Family Savings: -50.00 1 EA IGST 18 % 259.00 259.00 -50.00 209.00 6 39269080 705.444.56 BUSKVERK plant pot 9 in/outdoor grey AP 2 EA IGST 18 % 63.00 126.00 126.00 7 69139000 203.915.35 GRADVIS plant pot 15 grey AP IKEA Family Savings: -94.00 1 EA IGST 5 % 581.00 581.00 -94.00 487.00 Total: 18,942.00 INR © Inter IKEA Systems B.V. 2025`;

// Format B — legacy POS "Sales invoice" (2024). Names are POS-truncated.
const FORMAT_B = `Welcome to IKEA Bengaluru - Nagasandra IKEA India Private Ltd. Tax Invoice Date 08/12/2024 Number S57824A000000017 Place Of Supply KARNATAKA Item 30493345 / HSN 67021010 FEJKA artifi pttd pl ( 1 EA * 719.00) 719.00 incl. CGST 9.0% SGST 9.0% Item 00516409 / HSN 46021100 KLYNNON plant pot 12 ( 1 EA * 419.00) 419.00 incl. CGST 2.5% SGST 2.5% Item 50504055 / HSN 39249090 UPPDATERA box 24x17 ( 2 EA * 209.00) 418.00 Page 1 of 4 incl. CGST 9.0% SGST 9.0% Total Amount Payable 1,556.00 INR Total items: 4`;

// Format C — order-confirmation "Goods Summary" (the _0.pdf). Prices have no
// decimals; there is no printed grand total (we sum the rows).
const FORMAT_C = `Order Confirmation(iSOM) Order Number: 230000015 IKEA contact information Goods Summary Qty Description: Art Nr Service code Price Tot. Price * 1 SKRUVBY sideboard 120x38x90 black-blue AP 505.687.21 A 11,467 11,467 Thank you for shopping at IKEA.`;

// Credit Note — a return. Negative quantities/amounts; "NBO Furniture 15%" discount label.
const CREDIT_NOTE = `Original for Recipient Credit Note SELLER: IKEA India Pvt Ltd Document information: Order No: 220000016 Return reason: Sales Return Articles: # HSN/ SAC Item No. Description Quantity/ UoM Tax rate Unit price incl. tax Amount Discount Total amount 1 94036000 505.687.21 SKRUVBY sideboard 120x38x90 black-blue AP NBO Furniture 15%: -2,023.50 -1 EA IGST 18 % 13,490.00 -13,490.00 2,023.50 -11,466.50 Total: -11,466.50 INR`;

// The delivery T&C PDF that rides along with every order — no article rows.
const TERMS_PDF = `GeneralTermaandCondition Delivery Service Terms of Carriage This document sets out the arrangements that will apply to the purchase of an IKEA Delivery Service. Agreement 1. Delivery will take place at the location specified by the Customer.`;

describe("parseIkeaPdf — Format A (modern GST invoice)", () => {
  it("parses a simple two-item invoice with qty, price and total", () => {
    const r = parseIkeaPdf(FORMAT_A_SIMPLE)!;
    expect(r).not.toBeNull();
    expect(r.source).toBe("ikea");
    expect(r.kind).toBe("order");
    expect(r.merchant_name).toBe("IKEA");
    expect(r.order_ref).toBe("220000013");
    expect(r.total_amount).toBe(1136);
    expect(r.items).toEqual([
      { name: "GLADELIG mug 37 cl grey", qty: 2, price: 618 },
      { name: "GLADELIG mug 30 cl grey", qty: 2, price: 518 },
    ]);
  });

  it("keeps full names on discounted rows and uses the post-discount line total", () => {
    // Regression (2026-07-15): the first name-cleaner ate the whole description
    // back to the first space, turning "GRADVIS plant pot 15 grey" into "GRADVIS".
    const r = parseIkeaPdf(FORMAT_A_DISCOUNTS)!;
    expect(r.items).toHaveLength(7);
    expect(r.total_amount).toBe(18942);

    const gradvis = r.items.find((i) => i.name.startsWith("GRADVIS"))!;
    expect(gradvis.name).toBe("GRADVIS plant pot 15 grey"); // NOT "GRADVIS"
    expect(gradvis.price).toBe(487); // 581 − 94 discount, not 581

    const fejka = r.items.find((i) => i.name.startsWith("FEJKA N art ptplwpot"))!;
    expect(fejka.name).toBe("FEJKA N art ptplwpot 6cm 3p in/out Succulent 3p"); // "Succulent 3p" kept
    expect(fejka.price).toBe(209);

    // A non-discounted row keeps its clean name (trailing " AP" stripped).
    expect(r.items[0]).toEqual({ name: "HYLLIS shelv ut 40x27x183 in/outdoor", qty: 1, price: 3090 });
    // Multi-qty line total is the last money column.
    expect(r.items[2]).toEqual({ name: "OXBERG door 40x97 brown walnut effect", qty: 2, price: 4500 });
  });
});

describe("parseIkeaPdf — Format B (legacy Sales invoice)", () => {
  it("parses 'Item .. / HSN ..' rows and the payable total", () => {
    const r = parseIkeaPdf(FORMAT_B)!;
    expect(r.source).toBe("ikea");
    expect(r.total_amount).toBe(1556);
    expect(r.items).toEqual([
      { name: "FEJKA artifi pttd pl", qty: 1, price: 719 },
      { name: "KLYNNON plant pot 12", qty: 1, price: 419 },
      { name: "UPPDATERA box 24x17", qty: 2, price: 418 }, // "Page 1 of 4" noise ignored
    ]);
  });
});

describe("parseIkeaPdf — Format C (order confirmation goods summary)", () => {
  it("parses no-decimal prices and sums the rows for the total", () => {
    const r = parseIkeaPdf(FORMAT_C)!;
    expect(r.order_ref).toBe("230000015");
    expect(r.items).toEqual([
      { name: "SKRUVBY sideboard 120x38x90 black-blue", qty: 1, price: 11467 },
    ]);
    expect(r.total_amount).toBe(11467); // summed (no printed grand total)
  });
});

describe("parseIkeaPdf — Credit Note (refund)", () => {
  it("flags a return as kind=refund with positive magnitudes", () => {
    const r = parseIkeaPdf(CREDIT_NOTE)!;
    expect(r.kind).toBe("refund");
    expect(r.order_ref).toBe("220000016");
    expect(r.total_amount).toBe(11466.5); // abs of -11,466.50
    expect(r.items).toEqual([
      { name: "SKRUVBY sideboard 120x38x90 black-blue", qty: 1, price: 11466.5 },
    ]);
  });
});

describe("parseIkeaPdf — non-invoice text", () => {
  it("returns null for the delivery T&C PDF (no article rows)", () => {
    expect(parseIkeaPdf(TERMS_PDF)).toBeNull();
  });
  it("returns null for text with no IKEA marker", () => {
    expect(parseIkeaPdf("Some random receipt with 1 EA of nothing.")).toBeNull();
  });
});

// Silent-corruption cases surfaced by the boundary-prover (2026-07-15). Each of
// these FAILED an earlier draft of the parser; they lock the fixes in.
describe("parseIkeaPdf — boundary cases", () => {
  const A = (rows: string, total: string) =>
    `Original for Recipient Tax Invoice SELLER: IKEA India Pvt Ltd Document information: Order No: 111 Articles: ${rows} ${total}`;

  it("flags a refund by its negative total even when not titled 'Credit Note'", () => {
    // The reliable refund signal is negative amounts, not one hardcoded string —
    // a 'Refund Note' must not book as a positive purchase (matches a DEBIT).
    const r = parseIkeaPdf(A(
      "1 94036000 505.687.21 SKRUVBY sideboard AP -1 EA IGST 18 % 13,490.00 -13,490.00 -13,490.00",
      "Total: -13,490.00 INR",
    ).replace("Tax Invoice", "Refund Note"))!;
    expect(r.kind).toBe("refund");
    expect(r.total_amount).toBe(13490); // positive magnitude
  });

  it("recovers the item when the grand total isn't the literal 'Total:' token", () => {
    const r = parseIkeaPdf(A(
      "1 69120010 504.571.53 GLADELIG mug 37 cl grey AP 2 EA IGST 12 % 309.00 618.00 618.00",
      "Grand Total 618.00 INR",
    ));
    expect(r).not.toBeNull();
    expect(r!.items).toEqual([{ name: "GLADELIG mug 37 cl grey", qty: 2, price: 618 }]);
  });

  it("does not drop the LAST item when the total wording lacks a colon", () => {
    const r = parseIkeaPdf(A(
      "1 69120010 504.571.53 GLADELIG mug 37 cl grey AP 2 EA IGST 12 % 309.00 618.00 618.00 " +
        "2 69120010 705.814.63 KORKEN jar AP 1 EA IGST 12 % 360.00 360.00 360.00",
      "Grand Total 978.00 INR",
    ))!;
    expect(r.items.map((i) => i.name)).toEqual(["GLADELIG mug 37 cl grey", "KORKEN jar"]);
  });

  it("parses rows even when a 'Total:' string precedes the Articles section", () => {
    const r = parseIkeaPdf(
      "Original for Recipient Tax Invoice SELLER: IKEA India Pvt Ltd Total: 618.00 INR Articles: " +
        "1 69120010 504.571.53 GLADELIG mug 37 cl grey AP 2 EA IGST 12 % 309.00 618.00 618.00 Total: 618.00 INR",
    );
    expect(r).not.toBeNull();
    expect(r!.items).toHaveLength(1);
  });

  it("keeps the price when a 'Page N of M' break lands mid-row", () => {
    const r = parseIkeaPdf(A(
      "1 69120010 504.571.53 GLADELIG mug 37 cl grey AP 2 EA IGST 12 % Page 2 of 3 309.00 618.00 618.00",
      "Total: 618.00 INR",
    ))!;
    expect(r.items[0].price).toBe(618);
  });

  it("does not let a digit+'EA' token inside the description hijack the qty", () => {
    const r = parseIkeaPdf(A(
      "1 69120010 504.571.53 SMAGORA 2 EA pack storage box AP 3 EA IGST 12 % 309.00 927.00 927.00",
      "Total: 927.00 INR",
    ))!;
    expect(r.items[0].name).toBe("SMAGORA 2 EA pack storage box");
    expect(r.items[0].qty).toBe(3);
  });

  it("keeps qty:0 for a genuine zero-quantity freebie row", () => {
    const r = parseIkeaPdf(A(
      "1 69120010 504.571.53 FREEBIE gift AP 0 EA IGST 18 % 0.00 0.00 0.00",
      "Total: 0.00 INR",
    ))!;
    expect(r.items[0]).toHaveProperty("qty", 0);
  });

  it("parses Indian lakh-grouped totals (1,00,000.00)", () => {
    const r = parseIkeaPdf(A(
      "1 69120010 504.571.53 BIG sofa AP 1 EA IGST 18 % 1,00,000.00 1,00,000.00 1,00,000.00",
      "Total: 1,00,000.00 INR",
    ))!;
    expect(r.total_amount).toBe(100000);
    expect(r.items[0].price).toBe(100000);
  });

  it("keeps Swedish/unicode product names intact", () => {
    const r = parseIkeaPdf(A(
      "1 69120010 504.571.53 SMÅGÖRA JÄTTELIK plant pot AP 1 EA IGST 18 % 209.00 209.00 209.00",
      "Total: 209.00 INR",
    ))!;
    expect(r.items[0].name).toBe("SMÅGÖRA JÄTTELIK plant pot");
  });
});

describe("isIkeaSender", () => {
  it("matches IKEA's .com and .in domains and their subdomains, not lookalikes", () => {
    expect(isIkeaSender("IKEA <do-not-reply@ikea.com>")).toBe(true);
    expect(isIkeaSender("IKEA <information@cm.order.email.ikea.com>")).toBe(true);
    expect(isIkeaSender("no.reply@ikea.com")).toBe(true);
    expect(isIkeaSender("IKEA eInvoice <einvoice@receipt.email.ikea.in>")).toBe(true);
    expect(isIkeaSender("phish <billing@ikea.com.evil.example>")).toBe(false);
    expect(isIkeaSender("phish <billing@ikea.in.evil.example>")).toBe(false);
    expect(isIkeaSender("Amazon <order-update@amazon.in>")).toBe(false);
  });
});

describe("findPdfAttachments", () => {
  it("finds application/pdf AND octet-stream .pdf parts (IKEA uses the latter)", () => {
    const payload = {
      mimeType: "multipart/mixed",
      parts: [
        { mimeType: "text/html", body: { data: "x" } },
        { mimeType: "application/octet-stream", filename: "230000015_0.pdf", body: { attachmentId: "att0", size: 77552 } },
        { mimeType: "application/pdf", filename: "E579_TaxInvoice.pdf", body: { attachmentId: "att1", size: 44857 } },
        { mimeType: "image/png", filename: "logo.png", body: { attachmentId: "att2", size: 10 } },
      ],
    };
    const found = findPdfAttachments(payload);
    expect(found.map((f) => f.attachmentId)).toEqual(["att0", "att1"]);
  });
});

describe("parseOrderFromPdfs — gating + richest-wins", () => {
  it("returns null WITHOUT downloading for a non-IKEA sender", async () => {
    const getBytes = vi.fn();
    const out = await parseOrderFromPdfs("Amazon <x@amazon.in>", [{ filename: "a.pdf", getBytes }]);
    expect(out).toBeNull();
    expect(getBytes).not.toHaveBeenCalled();
  });

  it("keeps the richest PDF, ignores the T&C, and survives a broken PDF", async () => {
    // Two IKEA attachments arrive per order: the T&C PDF (no items) and the
    // real invoice. A third here is corrupt — it must be skipped, not fatal.
    const pdfs = [
      { filename: "terms.pdf", getBytes: async () => new TextEncoder().encode("terms") },
      { filename: "broken.pdf", getBytes: async () => new TextEncoder().encode("broken") },
      { filename: "invoice.pdf", getBytes: async () => new TextEncoder().encode("inv") },
    ];
    const extract = async (data: Uint8Array) => {
      const id = new TextDecoder().decode(data);
      if (id === "terms") return TERMS_PDF;
      if (id === "broken") throw new Error("Invalid PDF structure");
      return FORMAT_A_SIMPLE;
    };
    const out = await parseOrderFromPdfs("IKEA <do-not-reply@ikea.com>", pdfs, extract);
    expect(out).not.toBeNull();
    expect(out!.source).toBe("ikea");
    expect(out!.items).toHaveLength(2); // the invoice won; T&C + broken ignored
  });

  it("returns null when no attachment yields items", async () => {
    const pdfs = [{ filename: "terms.pdf", getBytes: async () => new Uint8Array() }];
    const out = await parseOrderFromPdfs(
      "IKEA <do-not-reply@ikea.com>", pdfs,
      async () => TERMS_PDF,
    );
    expect(out).toBeNull();
  });
});
