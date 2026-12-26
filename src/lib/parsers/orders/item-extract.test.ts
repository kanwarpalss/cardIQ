// Item-extractor tests. Every fixture is the REAL stripped body (or a faithful
// condensation, with made-up details) of an email in KP's Gmail (sampled 2026-07-15) that the parsers
// previously read 0 items from. If these break, coverage regressed on real layouts.

import { describe, it, expect } from "vitest";
import { extractItemsGeneral } from "./item-extract";

describe("extractItemsGeneral", () => {
  it("Instamart — 'Order Items 1 x <name> ₹price' (qty-first grocery list)", () => {
    const body =
      "Greetings from Instamart Your Instamart order id: 240000030009012 was successfully delivered. " +
      "Deliver To: Flat A101 Bengaluru Order Items 1 x Brik Oven Artisanal Sourdough Bread (Freshly Baked) ₹118.00 " +
      "1 x organic tattva Whole Wheat Flour Chakki Atta ₹289.00 1 x Milky Mist Greek Yoghurt ₹309.00 " +
      "2 x Theobroma cheese crackers (No Preservatives) ₹326.00 1 x Vim Floor Cleaner UltraPro (1 ltr) ₹230.00 " +
      "1 x Dettol Antiseptic Liquid ₹149.00 Grand Total ₹1421.00";
    const items = extractItemsGeneral(body);
    expect(items).toHaveLength(6);
    expect(items[0]).toEqual({ name: "Brik Oven Artisanal Sourdough Bread (Freshly Baked)", qty: 1, price: 118 });
    expect(items.find((i) => i.name.startsWith("Theobroma"))).toMatchObject({ qty: 2, price: 326 });
  });

  it("Dot Badges — 'Order summary … Product Quantity Price <name> ×2 ₹84' (× rows, header stripped)", () => {
    const body =
      "Thank you for your order Order summary Order #290009 ( 04/01/2026 ) Product Quantity Price " +
      "Talk Data to Me - Laptop Sticker ×2 ₹ 84.00 World in Suitcase - Laptop Sticker ×2 ₹ 84.00 " +
      "Woof Woof - Pin-back Button Badge ×1 ₹ 53.00 Luggage Tags - Musafir Hoon Yaaron ×1 ₹ 94.00 " +
      "Subtotal: ₹ 618.00 Discount: - ₹ 50.00 Total: ₹ 568.00";
    const items = extractItemsGeneral(body);
    expect(items).toHaveLength(4);
    expect(items[0]).toEqual({ name: "Talk Data to Me - Laptop Sticker", qty: 2, price: 84 });
    // The "Order #290009 … Product Quantity Price" header must NOT leak into name 1.
    expect(items[0].name).not.toMatch(/Product Quantity Price|290009/);
  });

  it("DaMENSCH — 'Product Price <name> Qty:1 INR 1690' (Qty-colon, INR)", () => {
    const body =
      "Order Details Order ID: 310010 Product Price " +
      "CRED X Damensch Trunks Combo 2 L (36-38 in / 90-95 cm) Qty:1 INR 1690 " +
      "Cart Total INR 1690 Discount INR 845 Grand Total INR 895";
    const items = extractItemsGeneral(body);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ qty: 1, price: 1690 });
    expect(items[0].name).toMatch(/Trunks Combo/);
  });

  it("Google Play — 'Item Price <name> ₹2,250/year' (qty-less single price, unit-led name kept)", () => {
    const body =
      "Google Play purchase Order number: SOP.3386 Item Price " +
      "200 GB (Google One) (by Google LLC) ₹2,250.00 Total : ₹2,250.00";
    const items = extractItemsGeneral(body);
    expect(items).toHaveLength(1);
    expect(items[0].name).toMatch(/Google One/);
    expect(items[0].price).toBe(2250);
  });

  it("Nicobar — 'Product details PER ITEM ALL ITEM(S) <name> Color:… Qty:1 … ₹790' (attribute theme + spacer junk)", () => {
    const body =
      "We're so happy to have you shop with us. Your order is confirmed.膙﻿͏膙﻿͏​​ " +
      "Your product details PER ITEM ALL ITEM(S) " +
      "Starfish Glass Color: Clear Size: 8.5 x 8 cm Qty : 1 Delivery by Jul 15 ₹790 ₹990 ₹790 " +
      "Palash Tall Mug Color: Multi Size: 9 x 9 x 15.5 Cm Qty : 1 Delivery by Jul 15 ₹905 ₹1290 ₹905 " +
      "Ele Palm Tall Mug Color: White Size: 13.8 x 9.3 x 14.8 Cm Qty : 1 Delivery by Jul 15 ₹580 ₹1140 ₹580 " +
      "SUBTOTAL ₹2275 SHIPPING ₹0 TOTAL ₹ 2275.00";
    const items = extractItemsGeneral(body);
    expect(items).toHaveLength(3);
    expect(items[0]).toEqual({ name: "Starfish Glass", qty: 1, price: 790 });
    expect(items[1]).toEqual({ name: "Palash Tall Mug", qty: 1, price: 905 });
    expect(items[2]).toEqual({ name: "Ele Palm Tall Mug", qty: 1, price: 580 });
  });

  it("does NOT emit fee/total/tax/address lines as items (qty-less guard + stopwords)", () => {
    const body =
      "Order Details Widget Deluxe ₹999 Shipping ₹0 IGST ₹59 Total ₹1058 " +
      "Billing Address Arjun Rana Flat A101 Bengaluru 560001 Grand Total ₹1058";
    const items = extractItemsGeneral(body);
    expect(items).toHaveLength(1);
    expect(items[0].name).toBe("Widget Deluxe");
  });

  it("Lacoste — GST-grid 'Items … <name> SKU:… 12 ₹230 1 ₹2,150.00'", () => {
    const body =
      "Your order summary is below. Your Order #OR2122-00000012 Placed on Sep 24, 2021 " +
      "Items CGST Rate (%) Amount SGST Rate (%) Amount UTGST Rate (%) Amount IGST Rate (%) Amount Qty Subtotal " +
      "Men's Contrast Strap And Oversized Crocodile Cotton Cap SKU: RK4711001 TU Color White 0 ₹0 0 ₹0 0 ₹0 12 ₹230 1 ₹2,150.00 " +
      "Subtotal ₹2,150.00 Shipping & Handling ₹0.00 IGST ₹230.36 Grand Total ₹2,150.00";
    const items = extractItemsGeneral(body);
    expect(items).toHaveLength(1);
    expect(items[0]).toEqual({ name: "Men's Contrast Strap And Oversized Crocodile Cotton Cap", qty: 1, price: 2150 });
  });

  it("DailyObjects — '<name> 729 1549 Order Status : Placed' (bare-number sale/MRP)", () => {
    const body =
      "HERE'S WHAT YOU ORDERED " +
      "Pebble MagSafe Compatible Charging Stand (Black) 729 1549 Order Status : Placed " +
      "Grey Velour Snap On Apple WatchBand (42/44/45/49mm) 1249 2599 Order Status : Placed " +
      "Blue Leather Loop Apple WatchBand (42/44/45/49mm) 949 1949 Order Status : Placed";
    const items = extractItemsGeneral(body);
    expect(items).toHaveLength(3);
    expect(items[0]).toEqual({ name: "Pebble MagSafe Compatible Charging Stand (Black)", price: 729 });
    expect(items[2].name).toMatch(/Blue Leather Loop/);
  });

  it("Sleepy Owl — single item after an address preamble (preamble stripped)", () => {
    const body =
      "Order Details Invoice Arjun Dev Rana Mehra Flat A101, Sample Towers MG Road " +
      "Bangalore, Karnataka 560001 Order 270011 Anti Fall, No Spill Coffee Mug + Free Coffee Blue ₹1,234 " +
      "Shipping I'll Pay Online ₹0 IGST ₹59 Total ₹1,234";
    const items = extractItemsGeneral(body);
    expect(items).toHaveLength(1);
    expect(items[0].name).toBe("Anti Fall, No Spill Coffee Mug + Free Coffee Blue");
    expect(items[0].price).toBe(1234);
  });

  it("returns nothing when there is no recognisable item block", () => {
    expect(extractItemsGeneral("Convenience Fee Rs. 12.71 Total GST Rs. 2.29 Total Amount Rs. 15")).toEqual([]);
  });
});
