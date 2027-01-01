const LABELS: Record<string, string> = {
  swiggy: "Swiggy", zomato: "Zomato", bigbasket: "BigBasket", amazon: "Amazon",
  blinkit: "Blinkit", shopify: "Shopify", generic: "Online", razorpay: "Payment receipt",
  smartbuy: "SmartBuy", ishop: "iShop", traveledge: "Travel Edge", bookmyshow: "BookMyShow", apple: "Apple", ikea: "IKEA", eazydiner: "EazyDiner", district: "District",
};

export function orderSourceLabel(source: string): string {
  return LABELS[source] ?? source;
}
