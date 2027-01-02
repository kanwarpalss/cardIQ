import { describe, expect, it } from "vitest";
import { parseOrderEmail } from "./registry";
import { merchantFromSender } from "./types";

// Each fixture keeps the wording and layout of a real mail. Every shop detail,
// name, amount and number is made up, and the amounts still add up.
const read = (from: string, subject: string, text: string) => parseOrderEmail(from, subject, text, "");
const names = (o: ReturnType<typeof read>) => o?.items.map(i => i.name);

describe("Amazon checkout mails", () => {
  const FROM = '"Amazon.in" <auto-confirm@amazon.in>';
  const block = (ref: string, rows: string, total: string) =>
    `Order #\n${ref}\nView or edit order\nhttps://www.amazon.in/your-orders/order-details?orderID=${ref}&ref_=x\n${rows}\nTotal\n${total} INR\n`;
  const item = (name: string, qty: number, price: string) => `* ${name}\n Quantity: ${qty}\n ${price} INR`;

  it("reads every item, multiplying the single-unit price", () => {
    const o = read(FROM, 'Ordered: "Steel Ruler..." and 1 more item',
      block("404-1111111-2222222", [item("Steel Ruler, 30 cm", 2, "150"), item("Desk Lamp", 1, "1200")].join("\n"), "1500"));
    expect(o).toMatchObject({ source: "amazon", kind: "order", order_ref: "404-1111111-2222222", total_amount: 1500 });
    expect(o?.items).toEqual([{ name: "Steel Ruler, 30 cm", qty: 2, price: 300 }, { name: "Desk Lamp", qty: 1, price: 1200 }]);
  });

  it("adds up several orders in one checkout, because the card is charged once", () => {
    const o = read(FROM, 'Ordered: "Steel Ruler..." and 1 more item',
      block("404-1111111-2222222", item("Steel Ruler", 1, "150"), "150") + block("404-3333333-4444444", item("Desk Lamp", 1, "1200"), "1240.50"));
    expect(o).toMatchObject({ total_amount: 1390.5, order_ref: "404-1111111-2222222 + 404-3333333-4444444" });
    expect(names(o)).toEqual(["Steel Ruler", "Desk Lamp"]);
  });

  it("knows a zero total under a priced item was paid from a balance, not by card", () => {
    const o = read(FROM, 'Ordered: "Desk Lamp"', block("404-1111111-2222222", item("Desk Lamp", 1, "1200"), "0"));
    expect(o).toMatchObject({ total_amount: 1200, card_paid_amount: 0 });
  });

  it("still ignores delivery mail", () => {
    expect(read('"Amazon.in" <order-update@amazon.in>', 'Delivered: "Desk Lamp"', "Your package was delivered! Order # 404-1111111-2222222")).toBeNull();
  });

  it("reads a Kindle book", () => {
    const o = read('"Amazon.in" <digital-no-reply@amazon.in>', "Amazon.in order of A Quiet Garden.",
      "Order Details\nOrder #: D01-1111111-2222222 ( https://www.amazon.in/x ) Placed on Thursday 17 December 2026\nMy alt (https://www.amazon.in/dp/B000)\nA Quiet Garden\nSold by: Amazon Asia-Pacific Holdings Private Limited\nItem Subtotal: ₹400.00\nPromotions: -₹0.00\nTotal Before Tax: ₹380.95\nTax Collected*: ₹19.05\n*Grand Total: ₹400.00\n");
    expect(o).toMatchObject({ source: "amazon", order_ref: "D01-1111111-2222222", total_amount: 400 });
    expect(names(o)?.[0]).toContain("A Quiet Garden");
  });
});

describe("shop mails whose amount or items used to be lost", () => {
  it("takes Total Due over the Total MRP printed above it", () => {
    const o = read("Oak & Rye <orders@oakandrye.example>", "Order #OR1001 confirmed",
      "Order #OR1001\n\nOrder Confirmed\n\nOrder summary\n-------------\n\nWalnut Pen Tray Brown\n\nSize: Brown\n\nQty : 1\n\nMRP ₹ 2,500\n\nTotal MRP\n\nMRP ₹ 2,500\n\nDiscount on MRP\n\nMRP ₹ 0\n\nCoupon Discount\n\n-MRP ₹ 300\n\nConvenience Fee\n\nMRP ₹ 0\n\nTotal Due\n\nMRP ₹ 2,200\n\nSelling Fast\n\nCork Board Large MRP ₹ 900\n");
    expect(o).toMatchObject({ order_ref: "OR1001", total_amount: 2200 });
    expect(o?.items).toHaveLength(1);
    expect(o?.items[0].name).toContain("Walnut Pen Tray");
  });

  it("reads labelled rows and the discounted order total (Brooks Brothers)", () => {
    const row = (name: string, price: number) => ` RECEIPT\n            \n                Item#: ${name}\n                Quantity: 1\n                Tracking#: Order Tracking\n            \n                PRICE\n                    Rs. ${price}\n`;
    const o = read('"Brooks Brothers" <support@brooksbrothers.in>', "Order Placed ",
      `Order No: FYTEST123456\n${row("Linen Shirt", 5000)}${row("Cotton Polo", 3000)} ORDER TOTAL\n Order Subtotal: Rs.8,000.00\n Order Total: Rs.4,500.00\n SHIPPING INFORMATION`);
    expect(o?.total_amount).toBe(4500);
    expect(o?.items).toEqual([{ name: "Linen Shirt", qty: 1, price: 5000 }, { name: "Cotton Polo", qty: 1, price: 3000 }]);
  });

  it("pairs IGP's amounts with the labels printed before them", () => {
    const o = read("IGP <support@igp.com>", "Your order 12345678 is confirmed. We're creating your box of happiness",
      "shipped together (2)\r\n          Price\r\n\r\n                  \u200bCeramic Mug\r\n\r\n                   Quantity : 1 \r\n                   Delivery Date : 17 Aug \r\n                   Shipping Type : Standard \r\n ₹\n 300\n \u200bPaper Lantern\n Quantity : 2 \n Delivery Date : 17 Aug \n Shipping Type : Standard \n ₹\n 700\n Order Total: \n Discount:\n Paid by Wallet:\n Paid by Customer(net):\n ₹\n 1000.0\n ₹\n 0.00000\n ₹\n 50.0\n ₹\n 950.00000\n Sender Details");
    expect(o).toMatchObject({ merchant_name: "IGP", order_ref: "12345678", total_amount: 950 });
    expect(o?.items).toEqual([{ name: "Ceramic Mug", qty: 1, price: 300 }, { name: "Paper Lantern", qty: 2, price: 700 }]);
  });

  it("reads BigBasket items from the stored text, which has no links", () => {
    const o = read('"bigbasket" <alerts@bigbasket.com>', "Your bigbasket order confirmation ( BNN-1000000001-20261031 )",
      "Order ID: BNN-1000000001-20261031 Sl No. Item Details Qty. Unit Price Sub Total Savings Fruits & Vegetables 1 fresho! Pumpkin 1 pc 2.0 Rs. 30.00 Rs. 60.00 Rs. 5.0 Beverages 1 Lemon Soda 300 ml 1.0 Rs. 40.00 Rs. 40.00 Rs. 0.0 Sub Total: Rs. 100.00 Final Total: Rs. 0.00 Happy shopping!");
    expect(o?.total_amount).toBe(100);
    expect(o?.items).toHaveLength(2);
    expect(o?.items[0]).toMatchObject({ qty: 2, price: 60 });
    expect(o?.items[1]).toMatchObject({ qty: 1, price: 40 });
  });

  it.each([
    ["a personal reply quoting the shop", "Asha Rao <asha.rao@gmail.com>", "Re: Order #OR1001 confirmed"],
    ["a courier", "Shift <noreply@shift.in>", "Your order is out for delivery"],
    ["BigBasket marketing", "bigbasket <alert@info.bigbasket.com>", "Your order deserves a treat"],
  ])("never turns %s into a purchase", (_, from, subject) => {
    expect(read(from, subject, "Order #OR1001 Order Confirmed Total ₹ 2,200 Items Walnut Pen Tray Qty: 1 ₹ 2,200")).toBeNull();
  });

  it("does not record a payment that failed", () => {
    expect(read("Home Shop <help@homeshop.example>", "Payment failed for your order HS1001", "Order HS1001 Order Total ₹ 2,200 Sofa Cover Qty: 1 ₹ 2,200")).toBeNull();
  });
});

describe("restaurant bills", () => {
  it.each(["Swiggy Dineout", "District by Zomato", "PAYEAZY", "Unknown", "N/A"])("does not read %s as a Dineout restaurant", (name) => {
    expect(read('"Swiggy Dineout" <noreply@swiggy.in>', "Swiggy Dineout Payment received for order ID: 100000000000001",
      `Your Swiggy Dineout payment of ₹410 at ${name} was completed. Order ID: 100000000000001.`)).toBeNull();
  });

  it.each(["The District Grill", "Dineout Kitchen", "Eazy Diner & Café", "123 Café"])("keeps %s as a District restaurant", (name) => {
    expect(read("District <receipts@district.in>", `Your bill payment at ${name}`,
      "Payment success. You paid: ₹410. Transaction ID: MADEUP-001.")).toMatchObject({ merchant_name: name, total_amount: 410 });
  });

  it("reads a Swiggy Dineout bill", () => {
    const o = read('"Swiggy Dineout" <noreply@swiggy.in>', "Swiggy Dineout Payment received for order ID: 100000000000001",
      "Hey Asha Rao, Stomach full, payment successful! Your Swiggy Dineout payment of Rs. 1800 at Juniper Kitchen was completed. You saved Rs. 200 on your bill today. Here's your payment summary: Order ID: 100000000000001 Date and Time: 2026-09-25 17:34:37 Paid to: Juniper Kitchen Bill Details Amount Total Bill ₹2000");
    expect(o).toMatchObject({ source: "swiggy", merchant_name: "Juniper Kitchen", total_amount: 1800, order_ref: "100000000000001" });
  });

  it("reads a food receipt even when its subject mentions a venue called Dineout Kitchen", () => {
    expect(read("noreply@swiggy.in", "Your Swiggy order from Dineout Kitchen was delivered",
      "Order ID: 100000000000001 BILL DETAILS Coconut pudding x1 ₹410 Paid Via UPI ₹410"))
      .toMatchObject({ source: "swiggy", total_amount: 410, items: [{ name: "Coconut pudding" }] });
  });

  it("separates the card from Zomato Money", () => {
    const o = read("Zomato Dining <noreply@zomato.com>", "Your bill payment at Juniper Kitchen",
      "Payment completed Fri, 14 August, 7:59 PM Transaction ID: 1000000001 | Code: 1111 Juniper Kitchen Bill Summary Bill amount ₹900 Total Amount Paid ₹900 via Bank ₹500.5 via Zomato Money ₹399.5 Disclaimer");
    expect(o).toMatchObject({ source: "zomato", merchant_name: "Juniper Kitchen", total_amount: 900, card_paid_amount: 500.5, voucher_paid_amount: 399.5 });
  });

  it("does not believe a split that doesn't add up", () => {
    const o = read("Zomato Dining <noreply@zomato.com>", "Your bill payment at Juniper Kitchen",
      "Transaction ID: 1000000001 Bill amount ₹900 Total Amount Paid ₹900 via Bank ₹500 via Zomato Money ₹100 Disclaimer");
    expect(o?.total_amount).toBe(900);
    expect(o?.card_paid_amount).toBeUndefined();
  });
});

describe("a Swiggy split payment that names neither side", () => {
  const bill = (how: string) => `Order ID: 123456789012 BILL DETAILS Synthetic meal x2 ₹200.00 Paid Via ${how} ₹200.00`;
  it("stays open to a card match instead of claiming ₹0 by card", () => {
    expect(read("noreply@swiggy.in", "Your Swiggy order was delivered", bill("Split Payment"))?.card_paid_amount).toBeUndefined();
  });
  it("still treats a wallet as no card payment", () => {
    expect(read("noreply@swiggy.in", "Your Swiggy order was delivered", bill("Swiggy Money"))?.card_paid_amount).toBe(0);
  });
});

describe("flights", () => {
  it("SmartBuy: route, date, flight and PNR", () => {
    const o = read('"SmartBuy" <donotreply@smartbuyoffers.co>', "Your Flight Booking with SmartBuy is Successful - Order Reference Number 10000000000000000001.",
      "Your flight booking via SmartBuy is Successful Booking ID: 10000000000000000001 Booked on: Sat, 19 Dec 2026 07:14:43 Departure Flight Hyderabad to Bangalore | Sun, 20 Dec 2026 21:35 | Saver IndiGo 6E - 100 PNR Number ABC1DE HYD Hyderabad Traveller Details Passenger Name Sector Mr. Asha Rao (ADT) HYD-BLR Economy Fare Summary Base Fare &#8377; 4,000 Total Tax &#8377; 1,000 Total &#8377; 5,000 Paid by Cash &#8377; 5,000 Baggage Policy");
    expect(o).toMatchObject({ source: "smartbuy", total_amount: 5000, order_ref: "10000000000000000001" });
    expect(names(o)?.[0]).toMatch(/Hyderabad → Bangalore · 20 Dec 2026 · IndiGo 6E-100 · .*PNR ABC1DE/);
  });

  const ishop = (points: string, net: string) => read("donotreply@ishoprewards.com", "Your Flight Booking with iShop is Successful - Order Reference Number ISFTEST00000001",
    `iShop Order ID ISFTEST00000001 Order Date 03 October 2026 Amount Paid &#8377; ${net} Onward Journey Sector - 1 Etihad AirwaysEY-100 AUH BLR Class Economy | Regular Airline PNR ABC1DE Thu, 22 Oct 2026 21:35 AUH Abu Dhabi Terminal: A Operated By: --> Fri, 23 Oct 2026 03:15 BLR Bangalore Terminal: T2 --> Payments Basefare &#8377; 6000.00 Total Tax &#8377; 2000.00 Points Value &#8377; ${points} Netpay &#8377; ${net} Contact Details`);
  it("iShop: the card pays the net amount less the points", () => {
    const o = ishop("1000.00", "8000.00");
    expect(o).toMatchObject({ source: "ishop", total_amount: 8000, card_paid_amount: 7000 });
    expect(names(o)?.[0]).toContain("Abu Dhabi (AUH) → Bangalore (BLR)");
  });
  it("iShop: nothing on the card when points cover it", () => expect(ishop("8000.00", "8000.00")?.card_paid_amount).toBe(0));
  it("iShop: refuses points worth more than the fare", () => expect(ishop("9000.00", "8000.00")).toBeNull());

  it("Yatra: what was paid, not the fare before discounts", () => {
    const o = read('"Yatra.com" <donotreply@yatra.com>', "Confirmation Email",
      "Your flight booking is confirmed Booking Reference Number - YTTEST0001 Flight Details Air India Express IX - 100 Pune Thu, 9 Jul, 2026 | 00:05 Bangalore Thu, 9 Jul, 2026 | 01:40 Lohegaon Airport Airline PNR ABC1DE Payment Details Total Flight Price Rs. 5,500.00 (-) Discount (-) Rs. 500.00 You paid Payment Mode : CreditCard Rs. 5,000.00 Important Information");
    expect(o).toMatchObject({ merchant_name: "Yatra", total_amount: 5000 });
    expect(names(o)?.[0]).toContain("Pune → Bangalore · 9 Jul 2026 · Air India Express IX-100");
  });
});

describe("bills and tickets", () => {
  it("Airtel", () => {
    expect(read("update@airtel.com", "Here’s your Airtel payment receipt!", "Dear Asha Rao Thank you for choosing Airtel. We have received a payment of Rs 1200.50 for your Bill payment | Recharging. Please find the payment receipt attached."))
      .toMatchObject({ merchant_name: "Airtel", total_amount: 1200.5, items: [{ name: "Airtel bill payment" }] });
  });
  it("BookMyShow: the total paid, with the ticket type", () => {
    const o = read('"BookMyShow" <tickets@bookmyshow.com>', "Booking Confirmation For Winter Fair",
      "BOOKING ID: TBTEST0001 Hey Asha, your booking is confirmed! Winter Fair Venue The Bay Date & Time Sun, 13 Dec, 2026 | 12:00pm Category Quantity Price FULL DAY TICKET 2 ₹400.00 Your ticket detail(s): View tickets Total amount paid ₹850.00 Ticket price ₹800.00 Convenience Fee ₹50.00 Paid using");
    expect(o).toMatchObject({ source: "bookmyshow", order_ref: "TBTEST0001", total_amount: 850 });
    expect(o?.items[0]).toMatchObject({ name: "Winter Fair · FULL DAY TICKET", qty: 2 });
  });
  it("PVR: the film and seats", () => {
    const o = read("PVR Cinemas <bookings@pvrinox.com>", "Ticket Booking Confirmation",
      "Thank you for choosing PVR INOX! Dear Asha Rao, Your seats have been booked Thank you for choosing PVR Cinemas --> THE LONG ROAD (HINDI) (UA) UA 2h 30m Ticket Order Summary: 2 Tickets (&#8377;400.00 + GST) &#8377;944.00 Online Booking Fee ₹56.00 Total Amount Paid: ₹1000.00 Order ID 100000000000001 Invoice");
    expect(o).toMatchObject({ merchant_name: "PVR Cinemas", total_amount: 1000, order_ref: "100000000000001" });
    expect(o?.items[0]).toMatchObject({ name: "Movie: THE LONG ROAD (HINDI)", qty: 2 });
  });
});

describe("the shop's name on a receipt", () => {
  const razorpay = (subject: string, text: string) => read("Razorpay <no-reply@razorpay.com>", subject, text)?.merchant_name;

  it("a Razorpay refund names the shop once, without the bank reference after it", () => {
    expect(razorpay("Refund successful for Oak Tray", "Oak Tray Oak Tray 11112222333344445555666 RRN for refund ID: rfnd_TESTONLY000001 Refund reference number (RRN) can be shared with the bank for refund tracking. ₹350.00 Refund Successful")).toBe("Oak Tray");
    expect(razorpay("Your refund is complete", "Oak Tray Oak Tray 00000000-1111-2222-3333-444444444444 RRN for refund ID: rfnd_TESTONLY000002 Refund reference number. ₹350.00 Refund Successful")).toBe("Oak Tray");
    expect(razorpay("Requesting details for OAK TRAY LIMITED refund", "OAK TRAY LIMITED 96 OAK TRAY LIMITED is paying you refund of ₹400.00")).toBe("OAK TRAY LIMITED");
  });

  it("part refunds of one payment keep their own numbers, and both mails about one refund share it", () => {
    const refund = (subject: string, text: string) => read("Razorpay <no-reply@razorpay.com>", subject, text)?.order_ref;
    const started = refund("Refund successful for Oak Tray", "Oak Tray Oak Tray ₹ 300 .00 Refund has been initiated Refund Id rfnd_TESTONLY000011 Payment Amount ₹ 350 . 00 Payment Id pay_TESTONLY000010");
    const traced = refund("RRN update for refund tracking", "Oak Tray Oak Tray 11112222333344445555666 RRN for refund ID: rfnd_TESTONLY000011 Refund Amount ₹ 300 . 00 Refund Id rfnd_TESTONLY000011 Payment Id pay_TESTONLY000010");
    const rest = refund("Refund successful for Oak Tray", "Oak Tray Oak Tray ₹ 50 .00 Refund has been initiated Refund Id rfnd_TESTONLY000012 Payment Amount ₹ 350 . 00 Payment Id pay_TESTONLY000010");
    expect([started, traced, rest]).toEqual(["rfnd_TESTONLY000011", "rfnd_TESTONLY000011", "rfnd_TESTONLY000012"]);
  });

  it("keeps a name that really repeats, when the subject says so", () => {
    expect(razorpay("Payment successful for Juniper Juniper", "Juniper Juniper ₹900.00 Paid Successfully Payment Id pay_TESTONLY000003")).toBe("Juniper Juniper");
  });

  it.each([
    ["Oak Tray Receipts <noreply@oaktray.example>", "Oak Tray"],
    ["Order Support - Oak Tray <orders@oaktray.example>", "Oak Tray"],
    ["\"Your order from Oak Tray\" <orders@oaktray.example>", "Oak Tray"],
    ["Oak Tray | Orders <orders@oaktray.example>", "Oak Tray"],
    ["Asha Rao (Support) <help@oaktray.com>", "Oaktray"],
    ["Made To Order <hello@madetoorder.example>", "Made To Order"],
    ["Oak Tray <hello@oaktray.example>", "Oak Tray"],
  ])("%s is from %s", (from, shop) => expect(merchantFromSender(from)).toBe(shop));
});
