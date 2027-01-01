import { describe, expect, it } from "vitest";
import { isNeverAnOrder, parseOrderEmail } from "./registry";

// Each fixture keeps the wording and layout of a real mail. Every shop detail,
// name, amount and number is made up, and the amounts still add up.
const read = (from: string, subject: string, text: string) => parseOrderEmail(from, subject, text, "");

describe("Swiggy receipts from 2020 to 2023, which state only a total", () => {
  const FROM = "Swiggy <noreply@swiggy.in>";
  const body = (rows: string, total: string) => `Order No: 123456789012\nRestaurant\nThe Blue Spoon\nYour Order Summary:\nOrder No: 123456789012\nOrder Status: Delivered\nOrdered from:\nThe Blue Spoon\nItem Name\nQuantity\nPrice\n${rows}\nItem Total: ₹ 300.00\nOrder Packing Charges: ₹ 10.00\nDelivery Fee (FREE with Swiggy One): FREE\nTaxes: ₹ 15.00\n${total}`;

  it("reads the restaurant, the dishes and the total, across line breaks", () => {
    const o = read(FROM, "Your Swiggy order was delivered on time", body("Lemon Rice\n1\n₹ 100\nPaneer Roll (200 kCal)\n2\n₹ 200", "Order Total: ₹ 325"));
    expect(o).toMatchObject({ source: "swiggy", merchant_name: "The Blue Spoon", total_amount: 325, order_ref: "123456789012" });
    expect(o?.items).toEqual([{ name: "Lemon Rice", qty: 1, price: 100 }, { name: "Paneer Roll (200 kCal)", qty: 2, price: 200 }]);
  });
  it("does not say how it was paid, because the mail doesn't", () => {
    const o = read(FROM, "Your Swiggy order was delivered on time", body("Lemon Rice\n1\n₹ 300", "Order Total: ₹ 325"));
    expect(o?.card_paid_amount).toBeUndefined();
    expect(o?.voucher_paid_amount).toBeUndefined();
  });
  it("reads the older order summary, and an add-on never leads the next dish", () => {
    const o = read(FROM, "Your Swiggy order summary for order no. 123456789012", body("Lemon Rice 1 ₹ 100\n-Extra Curd ₹ 40.00\nPaneer Roll 1 ₹ 160", "Grand Total: ₹ 325"));
    expect(o?.items.map(i => i.name)).toEqual(["Lemon Rice", "Paneer Roll"]);
  });
  it("ignores a summary of an order that was not delivered", () => {
    expect(read(FROM, "Your Swiggy order summary for order no. 123456789012", body("Lemon Rice 1 ₹ 300", "Grand Total: ₹ 325").replace("Status: Delivered", "Status: Cancelled"))).toBeNull();
  });
});

describe("Uber trips", () => {
  const FROM = "Uber Receipts <noreply@uber.com>", SUBJECT = "Your Friday evening trip with Uber";
  const body = (payments: string, total = "₹250.00") =>
    `[https://x.cloudfront.net/logo.png] Total ${total} December 9, 2026 Thanks for riding, Asha Total${total} Trip Charge₹240.00 Subtotal₹240.00 Payments ${payments} Visit the trip page [https://click.uber.com/f/a/x] License Plate: KA00AA0000 Uber Go 8.50 kilometers | 24 min 4:39 PM12, Rose Lane, Lakeside, Bengaluru, Karnataka 560001, India 5:04 PM7, Mill Road, Hilltop, Bengaluru, Karnataka 560002, India`;

  it("describes the ride and the card payment", () => {
    const o = read(FROM, SUBJECT, body("[https://x/visa.png] My Card ••••000012/9/26 5:05 PM ₹250.00"));
    expect(o).toMatchObject({ merchant_name: "Uber", total_amount: 250, card_paid_amount: 250, voucher_paid_amount: 0 });
    expect(o?.items[0].name).toBe("Ride · 12, Rose Lane → 7, Mill Road · 8.50 km");
  });
  it("knows Uber Cash is not a card charge", () => {
    expect(read(FROM, SUBJECT, body("[] Uber Cash₹250.00 12/9/26 5:05 PM"))).toMatchObject({ card_paid_amount: 0, voucher_paid_amount: 250, voucher_brand: "Uber" });
  });
  it("uses the main charge when a small difference was taken later", () => {
    expect(read(FROM, SUBJECT, body("[] My Card ••••000012/9/26 5:05 PM ₹240.00 [] My Card ••••00002/1/27 9:00 AM ₹10.00"))?.card_paid_amount).toBe(240);
  });
  it("does not count a payment that failed", () => {
    const o = read(FROM, SUBJECT, body("[] My Card ••••000012/9/26 5:05 PM [] ₹250.00Failed [] My Card ••••000012/9/26 5:09 PM ₹250.00"));
    expect(o?.card_paid_amount).toBe(250);
  });
  it("leaves the split open when the payments don't add up", () => {
    expect(read(FROM, SUBJECT, body("[] My Card ••••000012/9/26 5:05 PM ₹90.00"))?.card_paid_amount).toBeUndefined();
  });
  it.each(["Payment Failed - Your Friday evening trip with Uber", "Book a round trip with Uber Intercity"])("is not fooled by %j", subject => {
    expect(read(FROM, subject, body("[] My Card ••••000012/9/26 5:05 PM ₹250.00"))).toBeNull();
  });
  it("does not read a trip abroad as rupees", () => expect(read(FROM, SUBJECT, body("[] My Card ••••000012/9/26 5:05 PM £7.50", "£7.50").replaceAll("₹", "£"))).toBeNull());
});

describe("Flipkart orders", () => {
  const FROM = "Flipkart <noreply@nct.flipkart.com>";
  it("reads the full product name, where the rupee sign arrives as a dot", () => {
    const o = read(FROM, "Your Order for Cedar Desk Organi... has been successful",
      "Order placed on Jul 05, 2026 Order ID OD000000000000000001 Delivery by Mon, Jul 11, 2026 Amount Paid . 899 Manage Your Order 16 SuperCoins Will be credited after return period is over. click here Cedar Desk Organiser with Drawer . 899.0 Delivery by Mon, Jul 11, 2026 Seller: OakShop Shipping fee Rs. 40 Qty: 1 Shipping discount . -40 Item(s) total . 899 Amount Paid . 899");
    expect(o).toMatchObject({ merchant_name: "Flipkart", total_amount: 899, order_ref: "OD000000000000000001", items: [{ name: "Cedar Desk Organiser with Drawer", qty: 1, price: 899 }] });
  });
});

describe("names that used to swallow their neighbours", () => {
  it("BigBasket: the table heading is not part of the first item", () => {
    const o = read("bigbasket <alerts@bigbasket.com>", "Your bigbasket order confirmation ( BNN-1111111111-20260101 )",
      "Slot: Jan 2026 between 12:00 AM to 11:00 PM Sl No. Item Details Qty. Unit Price Sub Total Savings FROZEN ITEMS 1 Green Peas 1 kg 1.0 Rs. 135.00 Rs. 135.00 Rs. 0.0 2 Curd 400 g 2.0 Rs. 40.00 Rs. 80.00 Rs. 0.0 Sub Total: Rs. 215.00 Final Total: Rs. 215.00");
    expect(o?.items).toEqual([{ name: "Green Peas 1 kg", qty: 1, price: 135 }, { name: "Curd 400 g", qty: 2, price: 80 }]);
  });
  it("Swiggy: a free extra is an item of its own", () => {
    const o = read("Swiggy <noreply@swiggy.in>", "Your Swiggy order was delivered on time",
      "ORDER JOURNEY BILL DETAILS Small Fries x1 FREE Veg Wrap x2 ₹300 Item Total ₹300 Paid Via Credit/Debit card ₹300");
    expect(o?.items).toEqual([{ name: "Small Fries", qty: 1 }, { name: "Veg Wrap", qty: 2, price: 300 }]);
  });
});

describe("senders that never sell anything", () => {
  it.each([["Help <help@gyftr.com>", "Voucher not received"], ["ICICI <care@icici.bank.in>", "Re: your voucher booking"], ["Asha Rao <asha@gmail.com>", "Re: Order #OT1 confirmed"], ["x <track@delhivery.com>", "Delivered"]])("%s", (from, subject) => {
    expect(isNeverAnOrder(from, subject)).toBe(true);
  });
  it.each([["Travel <travel.edge@axisbank.com>", "Booking confirmed"], ["Shop <orders@oaktray.example>", "Re: Order #OT1 confirmed"], ["Asha Rao <asha@gmail.com>", "Order #OT1 confirmed"], ["x <a@notgyftr.com>", "Order"]])("but not %s", (from, subject) => {
    expect(isNeverAnOrder(from, subject)).toBe(false);
  });
});
