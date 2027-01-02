import { isGatewayOnly, paymentPayee, receiptDisplayName } from "./order-merchant";
import { orderSourceLabel } from "./order-source-label";
import { isAppleAccountUpdate } from "./parsers/orders/apple";
import { diningPlatformPayee, isDiningBillSummary, isDiningReceiptSubject, restaurantBillSource, restaurantFromSubject, restaurantName } from "./parsers/orders/dining";
import type { OrderItem } from "./parsers/orders/types";

type OrderRow = {
  source?: unknown;
  kind?: unknown;
  merchant_name?: unknown;
  raw_subject?: unknown;
  order_ref?: unknown;
  total_amount?: unknown;
  items?: unknown;
};

/** Shared by the Orders endpoint and the browser, which may have older rows cached. */
export function orderDisplay(order: OrderRow) {
  const source = typeof order.source === "string" ? order.source : "generic";
  const storedName = typeof order.merchant_name === "string" ? order.merchant_name : "";
  const subject = typeof order.raw_subject === "string" ? order.raw_subject : "";
  const dining = restaurantBillSource(source, subject);
  const restaurant = dining && (restaurantFromSubject(dining, subject) ?? restaurantName(storedName));
  if (dining && !restaurant) return null;
  // Older readers stored bare platform notices as generic or gateway orders.
  if (!dining && diningPlatformPayee(storedName)) return null;
  if ((source === "generic" || source === "razorpay") && isDiningReceiptSubject(subject)) return null;

  const items: OrderItem[] = [];
  let billBeforeDiscounts: number | undefined;
  const savedItems = Array.isArray(order.items) ? order.items as Array<OrderItem | null> : [];
  for (const item of savedItems) {
    if (typeof item?.name !== "string") continue;
    if (dining && isDiningBillSummary(item.name)) {
      if (item.price != null && item.price > Number(order.total_amount)) billBeforeDiscounts = item.price;
      continue;
    }
    const name = receiptDisplayName(item.name);
    if (name) items.push({ ...item, name });
  }
  if (order.kind === "order" && !items.length) {
    if (isGatewayOnly(storedName)) return null;
    // Older Apple readers treated a price in an account notice as a purchase.
    if (source === "apple" && !order.order_ref && isAppleAccountUpdate(subject)) return null;
  }

  const sourceLabel = dining === "dineout" ? "Dineout" : orderSourceLabel(source);
  const merchant = receiptDisplayName(paymentPayee(storedName));
  const name = restaurant || (merchant?.toLowerCase() === sourceLabel.toLowerCase() ? undefined : merchant) || items[0]?.name;
  return { name, items, sourceLabel, dining: !!dining, billBeforeDiscounts };
}
