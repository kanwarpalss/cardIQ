// Regression tests for order-email parsers (V2 feature C).
//
// Fixtures are condensed from REAL emails in KP's Gmail (sampled 2026-07-11):
//   swiggy    — "Your Swiggy order was successfully delivered", 2026-07-06
//   zomato    — "Your Zomato order from YUKI", 2026-06-22
//   bigbasket — "Your bigbasket order confirmation ( BNN-… )", 2026-07-03
//   amazon    — refund + Delivered subjects, 2026-07-02..11
// The wording and layout are real. Names, addresses, amounts and order numbers
// are made up (this repo is public) but still add up. If a parser change breaks
// any of these, it breaks on real mail.

import { describe, it, expect } from "vitest";
import { parseSwiggyOrder } from "./swiggy";
import { parseZomatoOrder } from "./zomato";
import { parseBigbasketOrder } from "./bigbasket";
import { parseAmazonOrder } from "./amazon";
import { ORDER_DISCOVERY_CLAUSES, parseOrderEmail } from "./registry";

it("discovers the separate Instamart receipt sender even outside Purchases", () => {
  expect(ORDER_DISCOVERY_CLAUSES).toContain("from:noreply@instamart.in");
});

// ── Swiggy ──────────────────────────────────────────────────────────────────

const SWIGGY_SUBJECT = "Your Swiggy order was successfully delivered";
const SWIGGY_TEXT =
  "₹220 saved on this order ₹36 saved with Swiggy ₹184 saved with Promotional Savings " +
  "ORDER JOURNEY Third Wave Coffee Shop No. 3 & 4, 49, Sahaney Sujan Park, Lulla Nagar, Pune, Maharashtra Jul 6, 10:20 AM " +
  "12, Building B2, Sample Nagar, Pune Jul 6, 10:50 AM Order ID: 240000010001234 " +
  "BILL DETAILS Hot Latte [Regular] x2 ₹512 With Milk (₹0) Restaurant Packaging ₹38.00 " +
  "Platform fee with GST ₹16.42 Discount Applied - ₹184.00 Delivery Fee (FREE with Swiggy One) ₹36 FREE " +
  "Taxes ₹15.10 Paid Via Credit/Debit card ₹397.00 Disclaimer: Attached is the invoice";
const SWIGGY_HTML = `
  <p style="margin: 0 12px 16px 12px; color: #02060C73; font-weight: 700;">ORDER JOURNEY</p>
  <p style="margin: 0;color: #02060CBF;font-size: 12px;font-weight: 700;line-height: 19px;">Third Wave Coffee</p>
  <p style="margin: 1px 0 0;">Shop No. 3 &amp; 4, 49, Sahaney Sujan Park, Lulla Nagar, Pune</p>
  <p style="margin: 0;color: #02060CBF;font-size: 12px;font-weight: 700;">Ma</p>
  <span>Order ID: <span>240000010001234</span></span>
  <div style="font-weight:700;">BILL DETAILS</div>
  <tr><td style="padding:8px 16px; font-size:14px;">Hot Latte [Regular] x2</td><td></td>
  <td align="right" style="padding:8px 16px;"><span>₹512</span></td></tr>
  <tr><td><div style="padding:4px 8px;">With Milk (₹0)</div></td></tr>
  <tr><td style="padding:8px 16px;">Restaurant Packaging</td><td></td><td align="right"><span>₹38.00</span></td></tr>
  <tr><td style="padding:8px 16px;">Paid Via Credit/Debit card</td><td></td><td align="right"><span>₹397.00</span></td></tr>`;

describe("parseSwiggyOrder", () => {
  const order = parseSwiggyOrder(SWIGGY_SUBJECT, SWIGGY_TEXT, SWIGGY_HTML);

  it("parses the real 2026-07-06 delivered email", () => {
    expect(order).not.toBeNull();
    expect(order!.source).toBe("swiggy");
    expect(order!.kind).toBe("order");
    expect(order!.order_ref).toBe("240000010001234");
  });

  it("total is the PAID amount (₹397), never the item subtotal (₹512)", () => {
    expect(order!.total_amount).toBe(397);
  });

  it("extracts restaurant from the ORDER JOURNEY block, not the delivery address", () => {
    expect(order!.merchant_name).toBe("Third Wave Coffee");
  });

  it("extracts items with qty and price, skipping addons and fee rows", () => {
    expect(order!.items).toEqual([{ name: "Hot Latte [Regular]", qty: 2, price: 512 }]);
  });

  it("returns null for Swiggy emails without a paid amount (promos)", () => {
    expect(parseSwiggyOrder("Craving something?", "50% off today only", "")).toBeNull();
  });

  it("accepts the Swiggy Gourmet subject variant", () => {
    const g = parseSwiggyOrder(
      "Your Swiggy Gourmet order was delivered superfast",
      "Order ID: 111222333444555 BILL DETAILS Sushi Box x1 ₹1200 Paid Via UPI ₹1,234.56",
      ""
    );
    expect(g).not.toBeNull();
    expect(g!.total_amount).toBe(1234.56);
  });

  it("declines a Swiggy delivery update that repeats the reference and payment but has no bill", () => {
    expect(parseOrderEmail("noreply@swiggy.in", "Your Swiggy Gourmet order was delivered before time",
      "Order ID: 900000012345 Order Status: Delivered Paid Via Credit/Debit card ₹410.00", "")).toBeNull();
  });

  it("declines a refunded Swiggy update that quotes the bill", () => {
    expect(parseOrderEmail("noreply@swiggy.in", "Your Swiggy order was delivered but refunded",
      "Order ID: 900000012345 BILL DETAILS Porridge x1 ₹410 Paid Via UPI ₹410", "")).toBeNull();
  });

  it("declines a shop delivery update when the only item name comes from the subject", () => {
    expect(parseOrderEmail("Oak Tray <orders@oaktray.example>", "Your order for Walnut Tray was delivered",
      "Order ID: OAK900001. Amount Paid ₹410.00. Track your delivery.", "")).toBeNull();
  });
});

// Format B — the COMMON "Your Order Summary" text-table template. Real email
// (Corner House Ice Cream, 2024-07-06). Had ZERO items until the text fallback:
// its item list, restaurant and order-ref live in plain text, not the HTML the
// Format-A parser reads. This block fails on the pre-fix parser.
describe("parseSwiggyOrder — Format B (Order Summary text table)", () => {
  const TEXT =
    "Greetings from Swiggy Your order was delivered in 36 minutes! Order No: 170000020005678 " +
    "Restaurant Corner House Ice Cream Your Order Summary: Order No: 170000020005678 " +
    "Order placed at: Saturday, July 6, 2024 10:12 PM Order Status: Delivered " +
    "Ordered from: Corner House Ice Cream GROUND FLOOR, BROOKE FIELD MALL " +
    "Item Name Quantity Price Cafe Caramel 1 ₹ 240 Death By Chocolate 1 ₹ 260 " +
    "Item Total: ₹ 500.00 Platform fee: ₹ 5.00 Taxes: ₹ 81.70 " +
    "Paid Via Credit/Debit card: ₹ 634.00 Order Total: ₹ 634";
  const o = parseSwiggyOrder("Your Swiggy order was delivered before time", TEXT, "");

  it("parses with the paid card amount as total", () => {
    expect(o).not.toBeNull();
    expect(o!.total_amount).toBe(634);
  });
  it("extracts every item with qty + price from the text table", () => {
    expect(o!.items).toEqual([
      { name: "Cafe Caramel", qty: 1, price: 240 },
      { name: "Death By Chocolate", qty: 1, price: 260 },
    ]);
  });
  it("reads the restaurant name from the text label", () => {
    expect(o!.merchant_name).toBe("Corner House Ice Cream");
  });
  it("reads the order ref from 'Order No:'", () => {
    expect(o!.order_ref).toBe("170000020005678");
  });
});

// ── Zomato ──────────────────────────────────────────────────────────────────

const ZOMATO_SUBJECT = "Your Zomato order from YUKI";
const ZOMATO_TEXT =
  "Hi Arjun Dev Rana, Thank you for ordering from YUKI ORDER ID: 8200000123 Delivered YUKI " +
  "71/1A, Khatha 1707, 3rd Floor, PLR Square, Sarjapur Road, Bangalore 1 X Volcano Roll. " +
  "Total paid - ₹812.47 Eternal employees or representatives will NEVER ask you";
const ZOMATO_HTML = `
  <p style="line-height:24px;color:#333;font-size:16px;">1 X Volcano Roll.</p>
  <p><strong>Total paid - ₹812.47</strong></p>`;

describe("parseZomatoOrder", () => {
  const order = parseZomatoOrder(ZOMATO_SUBJECT, ZOMATO_TEXT, ZOMATO_HTML);

  it("parses the real 2026-06-22 YUKI email", () => {
    expect(order).not.toBeNull();
    expect(order!.source).toBe("zomato");
    expect(order!.order_ref).toBe("8200000123");
    expect(order!.total_amount).toBe(812.47);
  });

  it("restaurant comes from the subject line", () => {
    expect(order!.merchant_name).toBe("YUKI");
  });

  it("items get name + qty (Zomato sends no per-item prices)", () => {
    expect(order!.items).toEqual([{ name: "Volcano Roll", qty: 1 }]);
  });

  it("parses multiple items from stripped text when no HTML (stored-body reparse path)", () => {
    const o = parseZomatoOrder(
      "Your Zomato order from Haka",
      "Thank you for ordering from Haka ORDER ID: 8100000456 1 X Sweet Corn Soup Chicken 1 X Veg Hakka Noodles Total paid - ₹584.35",
      ""
    );
    expect(o!.items).toEqual([
      { name: "Sweet Corn Soup Chicken", qty: 1 },
      { name: "Veg Hakka Noodles", qty: 1 },
    ]);
  });

  it("returns null for non-order Zomato emails (promos, rating nags)", () => {
    expect(parseZomatoOrder("How was YUKI?", "Rate your recent order", "")).toBeNull();
  });
});

// ── BigBasket ───────────────────────────────────────────────────────────────

const BB_SUBJECT = "Your bigbasket order confirmation ( BNN-2030000789-20260703 )";
const BB_TEXT =
  "BigBasket.com Dear Arjun Dev Rana, Thank you for your order at bigbasket Order No: BNN-2030000789-20260703 " +
  "Your order will be delivered to this address: Delivery slot: Fri, 03 Jul 2026 " +
  "Sl No. Item Details Qty. Unit Price Sub Total Savings CHILLED ITEMS " +
  "1 Nandini Curd 500 g 1.0 Rs. 31.00 Rs. 31.00 Rs. 0.0 " +
  "2 Akshayakalpa Organic Cow Milk - Pasteurized 500 ml 1.0 Rs. 48.00 Rs. 48.00 Rs. 0.0 " +
  "Bakery, Cakes & Dairy 1 Nandini GoodLife Toned Milk 500 ml 8.0 Rs. 34.00 Rs. 272.00 Rs. 0.0 " +
  "Sub Total: Rs. 516.72 Final Total: Rs. 0.00 Happy shopping! Team bigbasket";
const BB_HTML = `
  <a style="text-decoration:none;" href="https://www.bigbasket.com/pd/40149830/?utm_source=bigbasket">Nandini Curd 500 g </a>
  <a style="text-decoration:none;" href="https://www.bigbasket.com/pd/40148723/?utm_source=bigbasket">Akshayakalpa Organic Cow Milk - Pasteurized 500 ml </a>
  <a style="text-decoration:none;" href="https://www.bigbasket.com/pd/242671/?utm_source=bigbasket">Nandini GoodLife Toned Milk 500 ml </a>`;

describe("parseBigbasketOrder", () => {
  const order = parseBigbasketOrder(BB_SUBJECT, BB_TEXT, BB_HTML);

  it("parses the real 2026-07-03 confirmation email", () => {
    expect(order).not.toBeNull();
    expect(order!.source).toBe("bigbasket");
    expect(order!.order_ref).toBe("BNN-2030000789-20260703");
  });

  it("falls back to Sub Total when Final Total is BigBasket's broken 0.00", () => {
    expect(order!.total_amount).toBe(516.72);
  });

  it("extracts items with decimal qty and line subtotal", () => {
    expect(order!.items).toContainEqual({ name: "Nandini Curd 500 g", qty: 1, price: 31 });
    expect(order!.items).toContainEqual({ name: "Nandini GoodLife Toned Milk 500 ml", qty: 8, price: 272 });
    expect(order!.items).toHaveLength(3);
  });

  it("uses Final Total when it is a real amount", () => {
    const o = parseBigbasketOrder(
      "Your bigbasket order confirmation ( BNN-1-2 )",
      "Order No: BNN-1-2 Sub Total: Rs. 400.00 Final Total: Rs. 425.50",
      ""
    );
    expect(o!.total_amount).toBe(425.5);
  });

  it("returns null for delivery notices and marketing", () => {
    expect(parseBigbasketOrder("Your order is delivered", "Your order BNN-1-2 is delivered.", "")).toBeNull();
    expect(parseBigbasketOrder("These fruits won't wait, bigbasketeer", "Season ending soon", "")).toBeNull();
  });
});

// ── Amazon ──────────────────────────────────────────────────────────────────

describe("parseAmazonOrder", () => {
  it("parses the real refund email (amount + order ref, kind=refund)", () => {
    const o = parseAmazonOrder(
      "Refund on order 404-1234567-7654321",
      "Dear Customer, Greetings from Amazon.in We are writing to confirm that your refund for ₹73.58 has been processed for your Order # 404-1234567-7654321. This refund is for the following items",
      ""
    );
    expect(o).not.toBeNull();
    expect(o!.kind).toBe("refund");
    expect(o!.total_amount).toBe(73.58);
    expect(o!.order_ref).toBe("404-1234567-7654321");
  });

  it("ignores Delivered emails because Amazon's official export is the source of truth", () => {
    expect(parseAmazonOrder("Delivered: “Emwel Dog Food Mat,...”", "Your package was delivered.", "")).toBeNull();
  });

  it("returns null for review nags, returns, and shipping updates", () => {
    expect(parseAmazonOrder("Arjun Dev Rana, ever wonder if your reviews are getting noticed?", "Keep it up by reviewing", "")).toBeNull();
    expect(parseAmazonOrder("Your return for Amazon order 403-2345678-8765432", "You were then granted a refund. Please note that it takes 3-5 days", "")).toBeNull();
    expect(parseAmazonOrder("Shipped: “TIENER Glass Pitcher”", "Arriving tomorrow", "")).toBeNull();
  });
});

// ── Registry routing ────────────────────────────────────────────────────────

describe("parseOrderEmail (registry)", () => {
  it("routes by sender domain", () => {
    expect(parseOrderEmail("noreply@swiggy.in", SWIGGY_SUBJECT, SWIGGY_TEXT, SWIGGY_HTML)?.source).toBe("swiggy");
    expect(parseOrderEmail("Zomato <noreply@zomato.com>", ZOMATO_SUBJECT, ZOMATO_TEXT, ZOMATO_HTML)?.source).toBe("zomato");
    expect(parseOrderEmail("alerts@bigbasket.com", BB_SUBJECT, BB_TEXT, BB_HTML)?.source).toBe("bigbasket");
  });

  it("marketing sender alert@info.bigbasket.com does NOT route to the bigbasket parser", () => {
    expect(parseOrderEmail("alert@info.bigbasket.com", BB_SUBJECT, BB_TEXT, BB_HTML)).toBeNull();
  });

  it("unknown senders return null", () => {
    expect(parseOrderEmail("newsletters-noreply@linkedin.com", "Amazon goes for the quick commerce pie", "…", "")).toBeNull();
  });
});

// ── Boundary-prover regressions (2026-07-11) ────────────────────────────────
// Every test in this block FAILED on the first implementation — they encode
// real silent-wrong-answer bugs, not synthetic edge cases. TEST-01 compliant.

describe("parseSwiggyOrder — split payments (boundary-prover)", () => {
  it("preserves the whole split while identifying the direct-card portion", () => {
    const text =
      "Order ID: 240000010001234 BILL DETAILS " +
      "Paid Via Swiggy Money ₹50.00 Paid Via Credit/Debit card ₹347.00";
    const o = parseSwiggyOrder("Your Swiggy order was successfully delivered", text, "");
    expect(o).toMatchObject({
      total_amount: 397,
      card_paid_amount: 347,
      voucher_paid_amount: 50,
      voucher_brand: "Swiggy Money",
    });
  });

  it("falls back to the LAST 'Paid Via' line when none mentions a card", () => {
    const text = "Order ID: 111 BILL DETAILS Paid Via Swiggy Money ₹50.00 Paid Via UPI ₹347.00";
    const o = parseSwiggyOrder("Your Swiggy order was successfully delivered", text, "");
    expect(o!.total_amount).toBe(397);
    expect(o!.voucher_paid_amount).toBe(50);
  });

  it("handles lakh-separator totals (₹1,23,456.78)", () => {
    const text = "Order ID: 111222 BILL DETAILS Paid Via Credit/Debit card ₹1,23,456.78";
    const o = parseSwiggyOrder("Your Swiggy order was successfully delivered", text, "");
    expect(o!.total_amount).toBe(123456.78);
  });
});

describe("parseSwiggyOrder — cancelled orders (boundary-prover)", () => {
  it("does not parse a cancelled/refunded email as a normal paid order", () => {
    const o = parseSwiggyOrder(
      "Your Swiggy order was cancelled and refunded",
      "Order ID: 240000010001234 BILL DETAILS Paid Via Credit/Debit card ₹397.00",
      ""
    );
    expect(o).toBeNull();
  });
});

describe("parseBigbasketOrder — zero total (boundary-prover)", () => {
  it("a genuinely free order (both totals ₹0.00) is recorded, not dropped", () => {
    const o = parseBigbasketOrder(
      "Your bigbasket order confirmation ( BNN-1-2 )",
      "Order No: BNN-1-2 Sub Total: Rs. 0.00 Final Total: Rs. 0.00",
      ""
    );
    expect(o).not.toBeNull();
    expect(o!.total_amount).toBe(0);
  });

  it("still rejects confirmation-shaped emails where NO total line parses", () => {
    const o = parseBigbasketOrder(
      "Your bigbasket order confirmation ( BNN-1-2 )",
      "Order No: BNN-1-2 — totals arriving separately",
      ""
    );
    expect(o).toBeNull();
  });
});

describe("parseAmazonOrder — refund resilience (boundary-prover)", () => {
  it("a refund amount survives a short/odd order number", () => {
    const o = parseAmazonOrder(
      "Refund on order 123456",
      "your refund for ₹73.58 has been processed for your Order # 123456",
      ""
    );
    expect(o).not.toBeNull();
    expect(o!.total_amount).toBe(73.58);
    expect(o!.order_ref).toBe("123456");
  });

  it("a ₹0.00 refund is preserved, not falsy-dropped", () => {
    const o = parseAmazonOrder(
      "Refund on order 404-1-1",
      "your refund for ₹0.00 has been processed for your Order # 404-1234567-7654321",
      ""
    );
    expect(o).not.toBeNull();
    expect(o!.total_amount).toBe(0);
    expect(o!.kind).toBe("refund");
  });

  it("an all-ellipsis Delivered subject yields null, not a '.' item", () => {
    expect(parseAmazonOrder("Delivered: “...”", "Your package was delivered.", "")).toBeNull();
  });
});

describe("parseZomatoOrder — item edge cases (boundary-prover)", () => {
  it("keeps two REAL lines for the same item name with different quantities", () => {
    const o = parseZomatoOrder(
      "Your Zomato order from YUKI",
      "1 X Coke 2 X Coke Total paid - ₹240.00",
      ""
    );
    expect(o!.items).toEqual([
      { name: "Coke", qty: 1 },
      { name: "Coke", qty: 2 },
    ]);
  });

  it("still dedupes responsive-layout duplication (same name AND qty twice in HTML)", () => {
    const html = `<p>1 X Coke</p><p>1 X Coke</p>`;
    const o = parseZomatoOrder("Your Zomato order from YUKI", "Total paid - ₹90.00", html);
    expect(o!.items).toEqual([{ name: "Coke", qty: 1 }]);
  });

  it("accepts the colon separator variant ('Total paid: ₹X')", () => {
    const o = parseZomatoOrder("Your Zomato order from YUKI", "1 X Coke Total paid: ₹90.00", "");
    expect(o!.total_amount).toBe(90);
  });
});

describe("parseOrderEmail — sender boundary (boundary-prover)", () => {
  it("a domain merely CONTAINING 'amazon.in' must not route to the Amazon parser", () => {
    const result = parseOrderEmail(
      "billing@fakeamazon.in.phish-example.com",
      "Refund on order 404-1234567-7654321",
      "your refund for ₹9999.00 has been processed for your Order # 404-1234567-7654321",
      ""
    );
    expect(result).toBeNull();
  });

  it("display-name sender headers still route correctly", () => {
    const o = parseOrderEmail(
      "Amazon.in <payments-messages@amazon.in>",
      "Refund on order 404-1234567-7654321",
      "your refund for ₹73.58 has been processed for your Order # 404-1234567-7654321",
      ""
    );
    expect(o?.kind).toBe("refund");
  });
});

// ── Shopify (D2C) ────────────────────────────────────────────────────────────
// Fixtures condensed from REAL emails in KP's Gmail (2026-07-12):
//   Inmarwar  care@inmarwar.com   "Your order 10200300 confirmed."  Total ₹21,749
//   ThePostbox care@thepostbox.in "…Order #120045"                  Total ₹1,609
// Both are Shopify. Inmarwar's bank descriptor is "Raz*inmarwar" (name overlap);
// Postbox's is an unrelated "hourglass" (amount+time only) — see order-match.test.

const INMARWAR_SENDER = "Inmarwar <care@inmarwar.com>";
const INMARWAR_SUBJECT = "Your order 10200300 confirmed. We're processing your order.";
const INMARWAR_TEXT =
  "I N M A R W A R Thank you for your order. We are getting your order ready for shipment. " +
  "Order number, 10200300 Placed on 21 Jun 2026 Your order summary " +
  "Sideboard, solid sheesham wood and steel, 4 doors × 1 Rs. 21,749.00 " +
  "Subtotal Rs. 21,749.00 Shipping Rs. 0.00 Total Rs. 21,749 " +
  "Customer information Payment Razorpay secure";
const INMARWAR_HTML = '<img src="https://cdn.shopify.com/s/files/1/0260/x.jpg"/>';

const POSTBOX_SENDER = "The Postbox <care@thepostbox.in>";
const POSTBOX_SUBJECT = "The Postbox: Confirmation email for Order #120045";
const POSTBOX_TEXT =
  "This email confirms your order with The Postbox. #120045 " +
  "Spark - Stationery Zipper Case / Classic Tan Classic Tan Rs. 1,849.00 " +
  "Discount -Rs. 240.00 Subtotal Rs. 1,609.00 Total excl. tax Rs. 1,363.56 " +
  "Sales tax Rs. 245.44 Total Rs. 1,609.00 Rs. 1,609.00 Shipping Address";
const POSTBOX_HTML = '<a href="https://cdn.shopify.com/">logo</a>';

describe("parseOrderEmail — Shopify D2C brands", () => {
  it("Inmarwar: total, item (name × qty → price), order ref, merchant from sender", () => {
    const o = parseOrderEmail(INMARWAR_SENDER, INMARWAR_SUBJECT, INMARWAR_TEXT, INMARWAR_HTML);
    expect(o).not.toBeNull();
    expect(o!.source).toBe("shopify");
    expect(o!.kind).toBe("order");
    expect(o!.total_amount).toBe(21749);            // grand Total, not Subtotal
    expect(o!.order_ref).toBe("10200300");
    expect(o!.merchant_name).toBe("Inmarwar");
    expect(o!.items[0]).toEqual({
      name: "Sideboard, solid sheesham wood and steel, 4 doors",
      qty: 1,
      price: 21749,
    });
  });

  it("Postbox: picks grand Total (₹1,609), NOT 'Total excl. tax' (₹1,363.56) or Subtotal", () => {
    const o = parseOrderEmail(POSTBOX_SENDER, POSTBOX_SUBJECT, POSTBOX_TEXT, POSTBOX_HTML);
    expect(o).not.toBeNull();
    expect(o!.source).toBe("shopify");
    expect(o!.total_amount).toBe(1609);
    expect(o!.order_ref).toBe("120045");
    expect(o!.merchant_name).toBe("The Postbox");
  });

  it("Postbox REAL email: reads items from HTML when text/plain is junk CSS", () => {
    // The actual synced email: text/plain is leaked CSS (0 items until fixed),
    // while the HTML carries the order. Parser must read the HTML.
    const junkText = "96 /* remove spaces */ html, body { Margin: 0 !important; } * { -webkit-font-smoothing: antialiased; }";
    const realHtml =
      '<div>Order Confirmation Order No. #120045 11/07/2026 Hi Arjun,</div>' +
      '<table><tr><td>Items ordered</td></tr>' +
      '<tr><td>Spark - Stationery Zipper Case / Classic Tan Classic Tan The Postbox x 1 Rs. 1,849.00</td></tr>' +
      '<tr><td>Discount (Rs 240/- Off) -Rs. 240.00</td></tr>' +
      '<tr><td>Subtotal Rs. 1,609.00</td></tr><tr><td>Total excl. tax Rs. 1,363.56</td></tr>' +
      '<tr><td>Sales tax Rs. 245.44</td></tr><tr><td>Total Rs. 1,609.00</td></tr></table>';
    const o = parseOrderEmail(POSTBOX_SENDER, POSTBOX_SUBJECT, junkText, realHtml);
    expect(o).not.toBeNull();
    expect(o!.total_amount).toBe(1609);          // grand Total, from the HTML
    expect(o!.items).toHaveLength(1);
    expect(o!.items[0].name).toContain("Spark - Stationery Zipper Case");
    expect(o!.items[0]).toMatchObject({ qty: 1, price: 1849 });
  });

  it("PRDGY REAL: 'Order summary' header (no 'your') + variant suffix on the row", () => {
    // Gokwik-checkout Shopify theme: header is a bare "Order summary" and each
    // row carries a size variant between the qty and the price ("× 1 L ₹ …").
    const html =
      '<a href="https://cdn.shopify.com/">x</a>' +
      "Order summary PRDGY Love In Fur Oversized t-shirt × 1 L ₹ 1,849.00 " +
      "PRDGY Stuck in Traffic Oversized Tshirt × 1 L / Back ₹ 1,849.00 " +
      "Subtotal ₹ 3,698.00 Order discount -₹ 652.70 Total ₹ 3,045.30";
    const o = parseOrderEmail("PRDGY <support@prdgy.in>", "Order PC60017 confirmed", "", html);
    expect(o!.source).toBe("shopify");
    expect(o!.total_amount).toBe(3045.3); // grand Total, not Subtotal
    expect(o!.items).toHaveLength(2);
    expect(o!.items[0]).toMatchObject({ name: "PRDGY Love In Fur Oversized t-shirt", qty: 1, price: 1849 });
    expect(o!.items[1].name).toBe("PRDGY Stuck in Traffic Oversized Tshirt");
  });

  it("Ellementry REAL (Shopflo): 'Product Qty. Price' header, 'Bag Total' footer, repeated qty column", () => {
    const html =
      '<a href="https://cdn.shopify.com/">x</a>' +
      "Thank you for shopping with ellementry. Your order with id 120300450 has been placed successfully. " +
      "Product Qty. Price Crown Glass Bottle with Tumbler × 1 1 ₹ 1,264.00 " +
      "Drop Glass Water Bottle With Ceramic Stopper Set of 2 × 1 1 ₹ 1,529.00 " +
      "Bag Total ₹ 2,793.00 Shipping ₹ 00.0 Grand Total ₹ 2,643.00";
    const o = parseOrderEmail("ellementry <noreply@ellementry.com>", "Order 120300450 confirmed", "", html);
    expect(o!.source).toBe("shopify");
    expect(o!.total_amount).toBe(2643); // grand Total, not Bag Total
    expect(o!.items).toHaveLength(2);
    expect(o!.items[0]).toMatchObject({ name: "Crown Glass Bottle with Tumbler", qty: 1, price: 1264 });
    expect(o!.items[1]).toMatchObject({ name: "Drop Glass Water Bottle With Ceramic Stopper Set of 2", qty: 1, price: 1529 });
  });

  it("routes to Shopify only via signature — a marketplace sender still wins", () => {
    // BigBasket order text carrying a stray shopify URL must still parse as bigbasket.
    const o = parseOrderEmail(
      "BigBasket <alerts@bigbasket.com>",
      "Your bigbasket order confirmation ( BNN-2030000789-20260703 )",
      "Sub Total: Rs. 516.72 Final Total: Rs. 0.00",
      '<a href="cdn.shopify.com">x</a>'
    );
    expect(o!.source).toBe("bigbasket");
  });
});

// ── Generic fallback ─────────────────────────────────────────────────────────
// NOTE: SYNTHETIC shape (no confirmed non-Shopify D2C sample in Gmail). Tests
// the generic logic only — order-intent gate + labelled-total extraction.
describe("parseOrderEmail — generic any-merchant fallback", () => {
  it.each(["confirmed", "invoice", "is delivered"])("reads the same DailyObjects order ID from %s mail", (status) => {
    expect(parseOrderEmail("DailyObjects <orders@dailyobjects.example>", `Your DailyObjects order ${status}`,
      "Your order. Order ID · DEMOOBJTEST\nOrder Summary Item Name Quantity Price Canvas Sleeve 1 ₹520 Total Paid ₹520", ""))
      .toMatchObject({ merchant_name: "DailyObjects", order_ref: "DEMOOBJTEST", total_amount: 520 });
  });
  it("parses a non-Shopify order with an 'Amount Paid' total + brand from sender", () => {
    const o = parseOrderEmail(
      "BrandX <orders@brandx.co.in>",
      "Your BrandX order is confirmed",
      "Thank you for your order. Order number: BX-99213. Amount Paid Rs. 2,340.00. Ships in 3 days.",
      ""
    );
    expect(o).not.toBeNull();
    expect(o!.source).toBe("generic");
    expect(o!.total_amount).toBe(2340);
    expect(o!.merchant_name).toBe("BrandX"); // display name preferred, real casing kept
    expect(o!.order_ref).toBe("BX-99213");
  });

  it("a newsletter with no total is NOT an order (recorded as seen, not stored)", () => {
    const o = parseOrderEmail(
      "BrandX <news@brandx.co.in>",
      "New arrivals just for you",
      "Check out our latest collection. Shop now and save big!",
      ""
    );
    expect(o).toBeNull();
  });

  it("an order-shaped email with no extractable total → null (never a phantom order)", () => {
    const o = parseOrderEmail(
      "BrandX <orders@brandx.co.in>",
      "Your order has shipped",
      "Your order is on the way! Track your shipment here.",
      ""
    );
    expect(o).toBeNull();
  });

  it("recovers the item from the subject ('… Order for <X>') — the Flipkart pattern", () => {
    const o = parseOrderEmail(
      "Flipkart <noreply@flipkart.com>",
      "Your Order for DeckUp Bei 4-Door Engineered Wood Cabinet",
      "Thank you for your order. Order Id: OD12345678. Order Total Rs. 8,499.00",
      ""
    );
    expect(o).not.toBeNull();
    expect(o!.total_amount).toBe(8499);
    expect(o!.items).toEqual([{ name: "DeckUp Bei 4-Door Engineered Wood Cabinet" }]);
  });
});

// ── Merchant item overrides (KP-curated) ─────────────────────────────────────
describe("parseOrderEmail — merchant item overrides", () => {
  it("GoRally (bills via Razorpay, no items) → 'Pickleball Game'", () => {
    const o = parseOrderEmail(
      "Payments <no-reply@razorpay.com>",
      "Payment successful for GoRally",
      "GoRally ₹ 380.00 Paid Successfully Payment Id pay_MadeUpId000002 Method card XXXX-XXXX-XXXX-7402 " +
        "Paid On 18 May, 2026 03:54:15 PM IST",
      ""
    );
    expect(o).not.toBeNull();
    expect(o!.source).toBe("razorpay");
    expect(o!.merchant_name).toBe("GoRally");
    expect(o!.total_amount).toBe(380);
    expect(o!.items).toEqual([{ name: "Pickleball Game" }]);
  });

  it("Hudle + Hsquare (pickleball venues, via Razorpay) → 'Pickleball Game'", () => {
    const hudle = parseOrderEmail("no-reply@razorpay.com", "Payment successful for Hudle",
      "Hudle ₹ 400.00 Paid Successfully Payment Id pay_abc123 Paid On 1 Jun, 2026 06:00:00 PM IST", "");
    expect(hudle!.items).toEqual([{ name: "Pickleball Game" }]);
    const hsq = parseOrderEmail("no-reply@razorpay.com", "Payment receipt for your successful transaction",
      "Hsquare Sports Private Limited ₹ 500.00 Paid Successfully Payment Id pay_xyz789 Paid On 1 Jun, 2026", "");
    expect(hsq!.items).toEqual([{ name: "Pickleball Game" }]);
  });

  it("does not override a merchant whose parser already found real items", () => {
    // A Swiggy order keeps its real items even if its name matched nothing.
    const o = parseOrderEmail(
      "noreply@swiggy.in",
      "Your Swiggy order was delivered before time",
      "Restaurant Corner House Your Order Summary: Item Name Quantity Price Cafe Caramel 1 ₹ 240 " +
        "Item Total: ₹ 240.00 Paid Via Credit/Debit card: ₹ 250.00",
      ""
    );
    expect(o!.items).toEqual([{ name: "Cafe Caramel", qty: 1, price: 240 }]);
  });
});

// ── SmartBuy travel (flights + hotels) ───────────────────────────────────────
describe("parseOrderEmail — SmartBuy travel", () => {
  it("flight: itinerary (route, date, airline, passenger, PNR) + card amount", () => {
    const text =
      "smartbuy Flight --> Dear Rohan, Your flight booking through our booking partner CLEARTRIP is Successful! " +
      "Order ID 44000000000000001234 Order Date 15 Oct 2023 10:26:58 Amount Paid Rs 7,284 " +
      "Contact Number 9000000000 IndiGo 6E - 1234 IXC BLR Class E Quantity 1 Adult Ticket(s) " +
      "Airline PNR A1BCDE 2023-OCT-19 08:10 IXC Chandigarh Terminal :- 3 h 05 min --Via -- Non-Stop " +
      "2023-OCT-19 11:15 BLR Bangalore Terminal :- 1 Passengers Adult 1: Mr. Rohan Iyer " +
      "Payments Basefare Rs 4,740 Netpay Rs 7,284 Paid by points Rs 0 Paid by card Rs 7,284";
    const o = parseOrderEmail("SmartBuy <donotreply@smartbuyoffers.co>", "Your Flight Booking with SmartBuy is Successful", text, "");
    expect(o!.source).toBe("smartbuy");
    expect(o!.total_amount).toBe(7284);
    expect(o!.order_ref).toBe("44000000000000001234");
    const name = o!.items[0].name;
    expect(name).toContain("Chandigarh (IXC) → Bangalore (BLR)");
    expect(name).toContain("19 Oct 2023");
    expect(name).toContain("IndiGo 6E - 1234");
    expect(name).toContain("Mr. Rohan Iyer");
    expect(name).toContain("PNR A1BCDE");
  });

  it("hotel: name, dates, room, guest + the CARD portion (not the points-inclusive total)", () => {
    const text =
      "smartbuy Hotel --> Dear Arjun, Your hotel booking through our booking partner MAKEMYTRIP is Successful. " +
      "Order ID 43000000000000005678 Amount Paid Rs. 51,460 Contact Number 9000000000 " +
      "Goa Marriott Resort & Spa Miramar Beach, PO Box No 64 Panjim Goa -IN 2023-09-29 2023-10-01 " +
      "Guests room1 Guest room, 1 King, Garden view Inclusion NA Adult 1: Arjun Fare Summary " +
      "Room Type : Guest room, 1 King, Garden view No of Guests: room1 Adult : 2 " +
      "Netpay Rs 51,460 Paid by points Rs 4,475 Paid by card Rs 46,985";
    const o = parseOrderEmail("SmartBuy <donotreply@smartbuyoffers.co>", "Your Hotel Booking with SmartBuy is Successful", text, "");
    expect(o!.source).toBe("smartbuy");
    expect(o!.total_amount).toBe(46985); // paid by card, not ₹51,460 (points included)
    const name = o!.items[0].name;
    expect(name).toContain("Goa Marriott Resort & Spa Miramar Beach");
    expect(name).toContain("29 Sep 2023");
    expect(name).toContain("Guest room, 1 King, Garden view");
  });
});

// ── Apple (subscriptions + receipts) ─────────────────────────────────────────
describe("parseOrderEmail — Apple", () => {
  it("invoice: subscription name + charge", () => {
    const text =
      "Tax Invoice 7 July 2026 Order ID: MNMAA0001B Document: 690000000001 Apple Account: kp@example.com " +
      "Apple One Family (Monthly) SAC: 998439 Renews 8 August 2026 ₹ 397.00 Billing and Payment " +
      "Subtotal ₹ 336.44 IGST charged at 18% ₹ 60.56 Store Credit ₹ 397.00";
    const o = parseOrderEmail("Apple <no_reply@email.apple.com>", "Your invoice from Apple.", text, "");
    expect(o!.source).toBe("apple");
    expect(o!.total_amount).toBe(397);
    expect(o!.order_ref).toBe("MNMAA0001B");
    expect(o!.items).toEqual([{ name: "Apple One Family (Monthly)" }]);
  });

  it("invoice Format B: item after DOCUMENT NO. + TOTAL (BILLED-TO address first)", () => {
    // Real variant that returned null before: "APPLE ACCOUNT" (no colon), a
    // BILLED-TO address block, item after DOCUMENT NO., grand TOTAL.
    const text =
      "Tax Invoice APPLE ACCOUNT kp@example.com BILLED TO Store Credit Arjun Dev Mehra #100 Sector 99 " +
      "Chandigarh, CH 160000 IND INVOICE DATE 18 Sept 2024 ORDER ID MNMAA0002C DOCUMENT NO. 130000000002 " +
      "App Store YouTube Music YouTube Premium Family (Monthly) Renews 18 Oct 2024 SAC:998434 Report a Problem ₹ 279 " +
      "Subtotal ₹ 236 IGST charged at 18% ₹ 43 TOTAL ₹ 279";
    const o = parseOrderEmail("Apple <no_reply@email.apple.com>", "Your invoice from Apple.", text, "");
    expect(o!.source).toBe("apple");
    expect(o!.total_amount).toBe(279);
    expect(o!.order_ref).toBe("MNMAA0002C");
    expect(o!.items[0].name).toBe("App Store YouTube Music YouTube Premium Family (Monthly)");
  });

  it("invoice Format B: a movie rental", () => {
    const text =
      "Tax Invoice APPLE ACCOUNT kp@example.com BILLED TO Store Credit Arjun Dev Mehra #100 " +
      "ORDER ID MNMAA0003D DOCUMENT NO. 180000000003 Apple TV Her Drama Movie Rental Apple TV SAC:998433 " +
      "Report a Problem ₹ 180 Subtotal ₹ 153 IGST charged at 18% ₹ 27 TOTAL ₹ 180";
    const o = parseOrderEmail("Apple <no_reply@email.apple.com>", "Your invoice from Apple.", text, "");
    expect(o!.total_amount).toBe(180);
    expect(o!.items[0].name).toBe("Apple TV Her Drama Movie Rental Apple TV");
  });

  it("receipt: app/service line + TOTAL", () => {
    const text =
      "Receipt APPLE ACCOUNT kp@example.com DATE Jul 8, 2026 ORDER ID MNMAA0004E DOCUMENT NO. 820000000004 " +
      "Apple Services ₹ 100 Add Funds to Apple Account Arjun's iPhone Pro ₹ 100 TOTAL ₹ 100 Get help";
    const o = parseOrderEmail("Apple <no_reply@email.apple.com>", "Your receipt from Apple.", text, "");
    expect(o!.source).toBe("apple");
    expect(o!.total_amount).toBe(100);
    expect(o!.order_ref).toBe("MNMAA0004E");
    expect(o!.items[0].name).toContain("Add Funds to Apple Account");
  });
});

// ── Generic item tables (Dominos, Supertails, …) ─────────────────────────────
describe("parseOrderEmail — generic item tables", () => {
  it("Dominos: bare-decimal item rows", () => {
    const text =
      "Thank you for choosing Domino's. Order Confirmed Order No. 86 | 21-04-2020 Order Total Rs.645.00 " +
      "Items Qty Price Chicken Fiesta Medium | Wheat Thin Crust 1 500.00 Pepsi Black Can 2 120.00 " +
      "Sub Total : Rs.620.00 GST : Rs.25.00 Grand Total : Rs.645.00";
    const o = parseOrderEmail("Dominos India <do-not-reply@dominos.co.in>", "Order Successful", text, "");
    expect(o!.total_amount).toBe(645);
    expect(o!.items).toEqual([
      { name: "Chicken Fiesta Medium | Wheat Thin Crust", qty: 1, price: 500 },
      { name: "Pepsi Black Can", qty: 2, price: 120 },
    ]);
  });

  it("Supertails: a 'delivered' receipt WITH an item table is kept (not skipped as shipping)", () => {
    const text =
      "Woohoo! Delivered on Sat, 11 April Shipment details ID: ST270000000005 " +
      "Items QTY COST MSD Animal Health Bravecto (1 tablet) 2 ₹3726 " +
      "Payment details Total MRP ₹4382 Total Amount ₹3551 Your order is Prepaid";
    const o = parseOrderEmail("Supertails <support@send.supertails.com>", "Your Supertails order has been delivered!", text, "");
    expect(o).not.toBeNull();
    expect(o!.total_amount).toBe(3551);
    expect(o!.items).toEqual([{ name: "MSD Animal Health Bravecto (1 tablet)", qty: 2, price: 3726 }]);
  });
});

// ── Razorpay (universal payment rail) ────────────────────────────────────────
// Fixtures condensed from REAL emails in KP's Gmail (2026-07-12), no-reply@razorpay.com.
// The merchant string is the registered ENTITY ("HOURGLASS DESIGN PVT LTD"),
// which matches the bank descriptor "hourglass" — see order-match affinity.

describe("parseOrderEmail — Razorpay payments", () => {
  it("success: merchant entity, exact amount, payment id (matches bank descriptor)", () => {
    const o = parseOrderEmail(
      "no-reply@razorpay.com",
      "Payment successful for HOURGLASS DESIGN PVT LTD",
      "HOURGLASS DESIGN PVT LTD ₹1609.00 Paid Successfully Payment Id pay_MadeUpId000001 " +
        "Method card XXXX-XXXX-XXXX-7301 Paid On 11 Jul, 2026 03:29:39 PM IST Email kp@example.com",
      ""
    );
    expect(o).not.toBeNull();
    expect(o!.source).toBe("razorpay");
    expect(o!.kind).toBe("order");
    expect(o!.total_amount).toBe(1609);
    expect(o!.merchant_name).toBe("HOURGLASS DESIGN PVT LTD");
    expect(o!.order_ref).toBe("pay_MadeUpId000001");
  });

  it("FAILED payment is never stored (real: Fleck failed then instantly retried)", () => {
    const o = parseOrderEmail(
      "no-reply@razorpay.com",
      "Payment failed for Fleck",
      "Fleck ₹2931.60 Payment Failed In case your money has been debited, it will be credited...",
      ""
    );
    expect(o).toBeNull();
  });

  it("subscription charge: 'a payment of ₹X has been made' → order + subscription id", () => {
    const o = parseOrderEmail(
      "subscriptions@razorpay.com",
      "Subscription Initialized for Trendlyne.com",
      "Subscription Started at Trendlyne.com Subscription ID: sub_TAiywVNa0AJrIi " +
        "You have been successfully subscribed and a payment of ₹ 330 has been made.",
      ""
    );
    expect(o!.total_amount).toBe(330);
    expect(o!.merchant_name).toBe("Trendlyne.com");
    expect(o!.order_ref).toBe("sub_TAiywVNa0AJrIi");
  });
});

// The whole point of Razorpay: its entity name earns affinity with the bank
// descriptor that the brand's own order email cannot. Locked here end-to-end.
describe("order-match: Razorpay entity ↔ bank descriptor", () => {
  it("'HOURGLASS DESIGN PVT LTD' order matches a 'hourglass' bank txn at HIGH", async () => {
    const { matchOrderToTxn } = await import("../../order-match");
    const m = matchOrderToTxn(
      { source: "razorpay", kind: "order", total_amount: 1609, order_at: "2026-07-11T10:00:08Z",
        merchant_name: "HOURGLASS DESIGN PVT LTD" },
      [{ id: "t1", amount_inr: 1609, txn_at: "2026-07-11T09:59:00Z", merchant: "hourglass", txn_type: "debit" }]
    );
    expect(m).toEqual({ txnId: "t1", confidence: "high" });
  });
});

describe("parseOrderEmail — dining payments", () => {
  it("uses the named restaurant and the amount the diner paid in a PayEazy receipt", () => {
    const o = parseOrderEmail(
      "EazyDiner <noreply@eazydiner.com>",
      "Rs. 680 paid to Juniper Kitchen via PayEazy",
      "Payment Successful. Your PayEazy transaction is successful! PayEazy Transaction ID: DEMO-25 Restaurant Bill: ₹800 You Paid: ₹520 Paid To Restaurant ₹680",
      ""
    );
    expect(o).toMatchObject({ source: "eazydiner", merchant_name: "Juniper Kitchen", total_amount: 520, order_ref: "DEMO-25" });
  });

  it("uses the card portion when a District restaurant bill has a split payment", () => {
    expect(parseOrderEmail("District <receipts@district.in>", "Your bill payment at Juniper Kitchen",
      "Payment success\nYou paid : ₹735\nBill Summary\nTransaction ID\nDEMO-83\nBill Amount\n₹900\nTotal Amount Paid ₹735\nVia card ₹615", ""))
      .toMatchObject({ source: "district", merchant_name: "Juniper Kitchen", total_amount: 735, card_paid_amount: 615, order_ref: "DEMO-83" });
  });

  it.each([
    ["receipts@payu.in", "Payment Successful", "Payment Successful. Amount Paid ₹520."],
    ["receipts@billdesk.com", "Payment Successful", "Payment Successful. Amount Paid ₹520."],
    ["receipts@district.in", "Your District tickets", "Payment success. Amount Paid ₹520."],
    ["receipts@district.in", "Your bill payment at Juniper Kitchen", "Payment failed. Amount Paid ₹520."],
    ["receipts@eazydiner.com", "Your EazyDiner Prime order", "Payment Successful. Amount Paid ₹520."],
    ["receipts@eazydiner.com", "₹520 paid to Juniper Kitchen via PayEazy", "Payment Successful. Paid to restaurant ₹500."],
  ])("does not create a dining or generic order from %s / %s", (sender, subject, body) => {
    expect(parseOrderEmail(sender, subject, body, "")).toBeNull();
  });
});

describe("shipping-status emails are never treated as the order", () => {
  it("Shopify 'on its way' / 'shipped' pings are skipped (order email matches the charge instead)", () => {
    const body = "Your order summary Sub-total Rs 1609 Total Rs 1609 Widget × 1";
    expect(parseOrderEmail("care@thepostbox.in", "A shipment from order #19882 is on the way", body, "")).toBeNull();
    expect(parseOrderEmail("care@inmarwar.com", "Your order has shipped", body, "")).toBeNull();
    // The actual confirmation still parses.
    expect(parseOrderEmail("care@thepostbox.in", "Order #19882 confirmed", body, "")).not.toBeNull();
  });
});

// ── Bath & Body Works (order-bbw@apparelgroup.in) — condensed from the REAL
// BBW01000006 confirmation (2026-07-12). The format that beat the generic
// parser: a "YOUR ITEMS" header, then "<name> QTY <n> ₹<price> Form Size"
// rows, no per-item table header, "ORDER TOTAL" as the grand total. Before the
// fix this parsed to 0 items (total only). ──
const BBW_FROM = "Bath&Body Works <order-bbw@apparelgroup.in>";
const BBW_ITEMS_BODY =
  "Order Number BBW01000006 Dear Arjun, Thank you for your order. Order Confirmed " +
  "VIEW ORDER STATUS Your order can't be changed at this time. YOUR ITEMS " +
  "Backyard Honey Suckle QTY 1 ₹1,609.00 Form Size Multi QTY 1 ₹839.00 Form Size " +
  "Gingerbread Bakery QTY 1 ₹720.00 Form Size Pink Gumball QTY 1 ₹839.00 Form Size " +
  "Black QTY 1 ₹839.00 Form Size Not seeing everything in your order? Find complete details here " +
  "SHIPPING Ship To Arjun Rana MG Road Bangalore Karnataka 560001 Payment Method Razorpay " +
  "PAYMENT SUMMARY MERCHANDISE SUBTOTAL: ₹4,846.00 SHIPPING & HANDLING: ₹0.00 DISCOUNT - 10872.0 " +
  "ORDER TOTAL ₹4,361.00 Bath&BodyWorks";

describe("parseOrderEmail — Bath & Body Works (apparelgroup 'QTY n ₹' format)", () => {
  const o = parseOrderEmail(BBW_FROM, "Your Order has been Successfully placed", BBW_ITEMS_BODY, "");

  it("extracts all five items with qty + price", () => {
    expect(o).not.toBeNull();
    expect(o!.items).toEqual([
      { name: "Backyard Honey Suckle", qty: 1, price: 1609 },
      { name: "Multi", qty: 1, price: 839 },
      { name: "Gingerbread Bakery", qty: 1, price: 720 },
      { name: "Pink Gumball", qty: 1, price: 839 },
      { name: "Black", qty: 1, price: 839 },
    ]);
  });

  it("total is the ORDER TOTAL (₹4361), not the merchandise subtotal (₹4846)", () => {
    expect(o!.total_amount).toBe(4361);
  });

  it("'SUCCESSFULLY PACKED' / 'SUCCESSFULLY SHIPPED' status pings are dropped even though they carry items", () => {
    expect(parseOrderEmail(BBW_FROM, "YOUR ORDER HAS BEEN SUCCESSFULLY PACKED", BBW_ITEMS_BODY, "")).toBeNull();
    expect(parseOrderEmail(BBW_FROM, "YOUR ORDER HAS BEEN SUCCESSFULLY SHIPPED", BBW_ITEMS_BODY, "")).toBeNull();
  });
});

// ── Courier/logistics relays (Shiprocket: info@net.shiprocket.in) are never
// orders. Their status pings carry a total and often one spurious item, so the
// items==0 shipping guard misses them, and phrases like "reached your city" /
// "has been picked" aren't in the transit regex. They must be rejected by
// SENDER, before any parser runs. (Real leak: 13 Shiprocket rows shadowed real
// Birkenstock/Levi's/Cosmix orders, 2026-07 audit.) ──
describe("parseOrderEmail — logistics-intermediary senders are rejected", () => {
  const body = "Hi Arjun, your order total is ₹5,846. Order confirmed. Track your shipment.";
  it("drops a Shiprocket 'delivered' ping even though it has a total + an item", () => {
    expect(parseOrderEmail("Shiprocket <info@net.shiprocket.in>",
      "Arjun Dev Rana, your Birkenstock order has been delivered", body, "")).toBeNull();
  });
  it("drops a Shiprocket 'reached your city' ping (phrase absent from the transit regex)", () => {
    expect(parseOrderEmail("Shiprocket <info@net.shiprocket.in>",
      "your Cosmix order has reached your city", body, "")).toBeNull();
  });
  it("does NOT reject a real merchant that merely mentions a courier in the body", () => {
    expect(parseOrderEmail("BIRKENSTOCK <orders@birkenstock.example>",
      "Order #520007 confirmed", body + " Shipped via Shiprocket.", "")).not.toBeNull();
  });
});

// ── The Postbox item-name hygiene. The real #120045 confirmation repeats the
// variant and appends the brand, so the naive capture was
// "Spark - Stationery Zipper Case / Classic Tan Classic Tan The Postbox". The
// cleaned name must drop the trailing brand and the "x 1" tail. ──
describe("parseOrderEmail — Postbox item name is cleaned of brand/qty residue", () => {
  const POSTBOX_BODY =
    "Order Confirmation Order No. #120045 11/07/2026 Hi Arjun, This email confirms your order. " +
    "Items ordered Spark - Stationery Zipper Case / Classic Tan - Classic Tan " +
    "Spark - Stationery Zipper Case / Classic Tan Classic Tan The Postbox x 1 Rs. 1,849.00 " +
    "Discount (Rs 240/- Off) -Rs. 240.00 Subtotal Rs. 1,609.00 Total excl. tax Rs. 1,363.56 " +
    "Sales tax Rs. 245.44 Total Rs. 1,609.00 Payment Info Razorpay";
  const o = parseOrderEmail("The Postbox <care@thepostbox.in>", "The Postbox: Confirmation email for Order #120045", POSTBOX_BODY, "");

  it("parses one item at ₹1609 total", () => {
    expect(o!.total_amount).toBe(1609);
    expect(o!.items).toHaveLength(1);
  });

  it("item name starts with the product and does NOT include the brand or 'x 1'", () => {
    expect(o!.items[0].name).toMatch(/^Spark - Stationery Zipper Case/);
    expect(o!.items[0].name).not.toMatch(/The Postbox/);
    expect(o!.items[0].name).not.toMatch(/\bx\s*1\b/i);
    // The doubled title collapsed — "Spark" appears once, not twice.
    expect(o!.items[0].name.match(/Spark/g)).toHaveLength(1);
  });
});

// ── Pure Home & Living #PHL130008 — the "PREPAID-DISCOUNT" total trap. ──────────
// REAL email (msg 19f7000000000001, 2026-07-18). A ₹7,682 order was stored as
// ₹10: the generic parser's total-label list had an unanchored /paid/ that
// matched the "paid" inside "PRE-PAID-DISCOUNT" and grabbed the discount's
// "-₹ 10". Both parse paths must read ₹7,682:
//   • live sync → HTML has cdn.shopify.com → Shopify parser (was already correct)
//   • offline reparse (html="") → no Shopify signature → generic parser (the bug)
const PUREHOME_SENDER = '"Pure Home & Living" <customercare@purehomeandliving.com>';
const PUREHOME_SUBJECT = "Your order is confirmed ☑️";
// Condensed real plaintext body (the money-bearing section, verbatim wording).
const PUREHOME_TEXT =
  "Your Order is Confirmed! Excellent choice Arjun Dev! " +
  "Your Pure Home + Living order #PHL130008 has been placed successfully and will be dispatched soon. " +
  "ORDER DETAILS " +
  "Set of 2 Clear and Gold Dinner Plate with Goil Foil Rim × 2 ₹ 3,398 " +
  "Clear and Gold Serving Bowl with Gold Foil Rim × 2 ₹ 1,498 " +
  "Set of 2 Clear and Gold Side Bowl with Gold Foil Rim × 2 ₹ 1,148 " +
  "Set of 2 Clear and Gold Serving Bowls with Gold Foil Rim × 2 ₹ 1,648 " +
  "Discount PREPAID-DISCOUNT -₹ 10 " +
  "Subtotal (Inclusive of all taxes) ₹ 7,682 Shipping + COD Charges ₹ 0 Taxes ₹ 1,172 " +
  "Payment Method Total ₹ 7,682 You saved ₹ 10";
// Condensed real HTML — keeps the cdn.shopify.com marker (routes to Shopify) and
// the subtotal structure (Discount/-₹10 above the ₹7,682 grand Total).
const PUREHOME_HTML =
  '<img src="https://cdn.shopify.com/s/files/1/0694/2428/3942/files/black-new.png" alt="Pure Home &amp; Living"/>' +
  "<h3>ORDER DETAILS</h3>" +
  '<span class="order-list__item-title">Set of 2 Clear and Gold Dinner Plate with Goil Foil Rim × 2</span>' +
  '<p class="order-list__item-price">₹ 3,398</p>' +
  '<span class="order-list__item-title">Clear and Gold Serving Bowl with Gold Foil Rim × 2</span>' +
  '<p class="order-list__item-price">₹ 1,498</p>' +
  '<span class="order-list__item-title">Set of 2 Clear and Gold Side Bowl with Gold Foil Rim × 2</span>' +
  '<p class="order-list__item-price">₹ 1,148</p>' +
  '<span class="order-list__item-title">Set of 2 Clear and Gold Serving Bowls with Gold Foil Rim × 2</span>' +
  '<p class="order-list__item-price">₹ 1,648</p>' +
  '<tr class="subtotal-line"><td><span>Discount</span> <span>PREPAID-DISCOUNT</span></td><td><strong>-₹ 10</strong></td></tr>' +
  '<tr class="subtotal-line"><td><span>Subtotal (Inclusive of all taxes)</span></td><td><strong>₹ 7,682</strong></td></tr>' +
  '<tr class="subtotal-line"><td><span>Shipping + COD Charges</span></td><td><strong>₹ 0</strong></td></tr>' +
  '<tr class="subtotal-line"><td><span>Taxes</span></td><td><strong>₹ 1,172</strong></td></tr>' +
  '<tr class="subtotal-line"><td><span>Payment Method</span></td><td></td></tr>' +
  '<tr class="subtotal-line subtotal-line--total"><td><span>Total</span></td><td><strong>₹ 7,682</strong></td></tr>' +
  '<p class="total-discount">You saved <span>₹ 10</span></p>';

describe("parseOrderEmail — Pure Home 'PREPAID-DISCOUNT' must not become the total", () => {
  it("offline reparse (html='') reads ₹7,682, NOT the -₹10 discount (the bug)", () => {
    const o = parseOrderEmail(PUREHOME_SENDER, PUREHOME_SUBJECT, PUREHOME_TEXT, "");
    expect(o).not.toBeNull();
    expect(o!.source).toBe("generic");         // no Shopify signature in text alone
    expect(o!.total_amount).toBe(7682);         // was 10 before the \bpaid\b fix
    expect(o!.order_ref).toBe("PHL130008");
    expect(o!.merchant_name).toBe("Pure Home & Living");
  });

  it("live path (HTML present) routes to Shopify and also reads ₹7,682 with all 4 items", () => {
    const o = parseOrderEmail(PUREHOME_SENDER, PUREHOME_SUBJECT, PUREHOME_TEXT, PUREHOME_HTML);
    expect(o).not.toBeNull();
    expect(o!.source).toBe("shopify");
    expect(o!.total_amount).toBe(7682);
    expect(o!.items).toHaveLength(4);
    expect(o!.items[0]).toMatchObject({ name: "Set of 2 Clear and Gold Dinner Plate with Goil Foil Rim", qty: 2, price: 3398 });
  });
});
