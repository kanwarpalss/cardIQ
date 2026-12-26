import { describe, it, expect } from "vitest";
import { findBlinkitOrderTargets, mergeBlinkitOrders, parseBlinkitOrderDetails, parseBlinkitOrders } from "./blinkit-json";

describe("parseBlinkitOrders (shape-tolerant)", () => {
  // A plausible Blinkit-style envelope: {data:{orders:[{...items:[...]}]}}.
  const json = {
    data: {
      orders: [
        {
          order_id: "ORD700000019",
          created_at: "2026-07-10T08:15:00Z",
          grand_total: 536,
          items: [
            { product_name: "Amul Gold Milk 500ml", quantity: 2, price: 72 },
            { product_name: "Britannia Brown Bread", qty: 1, selling_price: 47 },
          ],
        },
        {
          order_id: "ORD700000020",
          order_time: 1752000000000,
          items: [{ name: "Surf Excel 1kg", count: 1, mrp: 230 }],
        },
      ],
    },
  };

  const orders = parseBlinkitOrders(json);

  it("finds both orders inside the nested envelope", () => {
    expect(orders.map((o) => o.orderRef).sort()).toEqual(["ORD700000019", "ORD700000020"]);
  });

  it("reads item name/qty/price via aliases (product_name/qty/selling_price)", () => {
    const o = orders.find((o) => o.orderRef === "ORD700000019")!;
    expect(o.items).toEqual([
      { name: "Amul Gold Milk 500ml", qty: 2, price: 72 },
      { name: "Britannia Brown Bread", qty: 1, price: 47 },
    ]);
    expect(o.total).toBe(536);
    expect(o.orderedAt).toBe("2026-07-10T08:15:00.000Z");
  });

  it("handles epoch-millis dates and falls back to summed total", () => {
    const o = orders.find((o) => o.orderRef === "ORD700000020")!;
    expect(o.items[0]).toEqual({ name: "Surf Excel 1kg", qty: 1, price: 230 });
    expect(o.total).toBe(230);
    expect(o.orderedAt).toBe(new Date(1752000000000).toISOString());
  });

  it("returns [] when no order-like objects are present", () => {
    expect(parseBlinkitOrders({ hello: "world", nums: [1, 2, 3] })).toEqual([]);
  });

  it("drops conventional orders with no trustworthy date", () => {
    expect(parseBlinkitOrders({
      order_id: "NO-DATE",
      total: 99,
      items: [{ name: "Mystery item", price: 99 }],
    })).toEqual([]);
  });

  it("reads Blinkit's real order-history widget shape", () => {
    const orders = parseBlinkitOrders({
      response: { snippets: [{
        widget_type: "order_history_container_vr",
        data: { items: [
          {
            data: {
              subtitle: { text: "10 Jul, 8:15 AM" },
              left_underlined_subtitle: { text: "₹536.50" },
            },
            tracking: { common_attributes: { order_id: "BLK-700000019" } },
          },
          { data: { title: { text: "Order details" } } },
          { data: { horizontal_item_list: [
            { data: { image: { accessibility_text: { text: "Amul Gold Milk 500 ml" } } } },
            { data: { image: { accessibility_text: { text: "Britannia Brown Bread" } } } },
          ] } },
        ] },
      }] },
    }, new Date(2026, 6, 15, 12, 0, 0));

    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({
      orderRef: "BLK-700000019", merchant: "Blinkit", total: 536.5,
      items: [{ name: "Amul Gold Milk 500 ml" }, { name: "Britannia Brown Bread" }],
    });
    expect(new Date(orders[0].orderedAt).getFullYear()).toBe(2026);
    expect(new Date(orders[0].orderedAt).getMonth()).toBe(6);
    expect(new Date(orders[0].orderedAt).getDate()).toBe(10);
  });

  it("infers the preceding year for a future-looking no-year label", () => {
    const orders = parseBlinkitOrders({ response: { snippets: [{
      widget_type: "order_history_container_vr",
      data: { items: [
        { data: { subtitle: { text: "31 Dec, 9:00 PM" }, left_underlined_subtitle: { text: "₹99" } }, tracking: { common_attributes: { order_id: "BLK-OLD" } } },
        { data: {} },
        { data: { horizontal_item_list: [{ data: { image: { accessibility_text: { text: "Bananas" } } } }] } },
      ] },
    }] } }, new Date(2026, 0, 2, 12, 0, 0));
    expect(new Date(orders[0].orderedAt).getFullYear()).toBe(2025);
  });

  it("reads every product, paid price, quantity, total and placed time from an order-detail response", () => {
    const details = parseBlinkitOrderDetails({ is_success: true, response: { snippets: [
      { widget_type: "z_v3_image_text_snippet_type_30", data: { title: { text: "Nandini Paneer" }, subtitle1: { text: "200 g x 1" }, subtitle3: { text: "₹92" } }, tracking: { common_attributes: { order_id: "1880000018", product_id: "37076" } } },
      { widget_type: "z_v3_image_text_snippet_type_30", data: { title: { text: "Banana - Pack of 2" }, subtitle1: { text: "2 x 3 pcs x 2" }, subtitle3: { text: "~~ ₹118 ~~ ₹94" } }, tracking: { common_attributes: { order_id: "1880000018", product_id: "534991" } } },
      { widget_type: "cart_bill_item", data: { left_header: { text: "Bill total" }, right_header: { text: "₹972" } } },
      { widget_type: "v2_restaurant_card_vr_type_4", data: { title: { text: "Order placed" }, subtitle2: { text: "placed on Sun, 22 Mar'26, 9:37 AM" } } },
    ] } });
    expect(details).toEqual([{
      orderRef: "1880000018", merchant: "Blinkit", total: 972,
      orderedAt: new Date(2026, 2, 22, 9, 37, 0, 0).toISOString(),
      items: [{ name: "Nandini Paneer", qty: 1, price: 92 }, { name: "Banana - Pack of 2", qty: 2, price: 94 }],
    }]);
  });

  it("replaces a history tile's truncated products with full detail", () => {
    const merged = mergeBlinkitOrders(
      [{ orderRef: "1880000018", orderedAt: "2026-03-22T04:07:00.000Z", merchant: "Blinkit", total: 972, items: [{ name: "Nandini Paneer" }] }],
      [{ orderRef: "1880000018", orderedAt: "2026-03-22T04:07:00.000Z", merchant: "Blinkit", total: 972, items: [{ name: "Nandini Paneer" }, { name: "Orange Carrot", qty: 3, price: 47 }] }],
    );
    expect(merged[0].items).toHaveLength(2);
    expect(merged[0].items[1]).toEqual({ name: "Orange Carrot", qty: 3, price: 47 });
  });

  it("inherits a history date for undated details and drops undated detail-only captures", () => {
    const undatedDetails = parseBlinkitOrderDetails({ response: { snippets: [
      { widget_type: "z_v3_image_text_snippet_type_30", data: {
        title: { text: "Milk" }, subtitle1: { text: "x 1" }, subtitle3: { text: "₹60" },
      }, tracking: { common_attributes: { order_id: "BLK-DATE", product_id: "1" } } },
    ] } });
    const history = [{
      orderRef: "BLK-DATE", orderedAt: "2026-07-10T08:15:00.000Z",
      merchant: "Blinkit", total: 60, items: [{ name: "Milk" }],
    }];

    expect(mergeBlinkitOrders(history, undatedDetails)[0].orderedAt).toBe("2026-07-10T08:15:00.000Z");
    expect(mergeBlinkitOrders([], undatedDetails)).toEqual([]);
  });

  it("discovers order/cart pairs from tracking and detail-action URLs", () => {
    expect(findBlinkitOrderTargets({ response: { snippets: [
      { tracking: { common_attributes: { order_id: 1880000018, cart_id: 2870000021 } } },
      { data: { click_action: { fetch_api: { url: "v1/layout/order_details/1880000022?cart_id=2870000023" } } } },
    ] } })).toEqual([
      { orderId: "1880000018", cartId: "2870000021" },
      { orderId: "1880000022", cartId: "2870000023" },
    ]);
  });
});
