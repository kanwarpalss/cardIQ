const GATEWAY = String.raw`(?:pay\s*u|pyu|razor\s*pay|razp?|bill\s*desk|cc\s*avenue|ccave?|cashfree)`;
const GATEWAY_NAME = new RegExp(String.raw`^${GATEWAY}\b`, "i");
const GATEWAY_PREFIX = new RegExp(String.raw`^${GATEWAY}(?:\s+payments?(?:\s+(?:private|pvt|limited|ltd))*)?\s*[*:/–—-]\s*`, "i");

/** Some bank descriptors contain a real payee after the processor. */
export function paymentPayee(descriptor: string | null | undefined): string {
  const name = descriptor?.trim() ?? "";
  const payee = name.replace(GATEWAY_PREFIX, "");
  if (!GATEWAY_NAME.test(name)) return payee;
  return GATEWAY_NAME.test(payee) || !/[a-z0-9]{3}/i.test(payee) ? "" : payee;
}

export function isGatewayOnly(name: string | null | undefined): boolean {
  return !!name?.trim() && !paymentPayee(name);
}

/** Drop literal placeholders and receipt metadata while keeping actual names. */
export function receiptDisplayName(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  const name = value.replace(/\s+/gu, " ").trim();
  if (!/\p{L}|^\d{2,4}$/u.test(name)) return;
  if (/^(?:unknown(?: merchant| restaurant)?|n\/?a|none|null|online|merchant|seller|restaurant(?: name)?|order|item|product|purchase|refund|payment(?: receipt)?|invoice|bill)[.!]?$/i.test(name)) return;
  if (/^(?:https?:\/\/|(?:order\s+(?:id|no\.?|number|status)|tracking\s+(?:id|number)|sku|qty|quantity|total\s+(?:amount|paid|due))\s*[:#])/i.test(name)) return;
  if (/^your\s.{0,80}\b(?:order|package|parcel)\b.{0,60}\b(?:delivered|shipped|dispatched|packed|out for delivery|on its way)\b/i.test(name)) return;
  return name;
}

/** A line the bank adds itself ("1% CashBack_Reversal", a fee, interest). It pays for nothing. */
export function isBankEntry(name: string | null | undefined): boolean {
  return /cash\s*back.*reversal|\bbank fees$|^foreign currency fee$|^emi interest$|\bfinance charges?\b/i.test(name?.trim() ?? "");
}

const BILLING_BRANDS = [
  /^(?:www\s+)?bath\s*(?:and\s*)?body(?:\s*w(?:o(?:r(?:k(?:s)?)?)?)?)?(?:\s+(?:in|com|india|gurgaon|gurugram))?$/i,
  /^(?:www\s+)?daily\s*ob(?:j(?:e(?:c(?:t(?:s)?)?)?)?)?(?:\s+(?:in|com|india|gurgaon|gurugram))?$/i,
];

function billingBrand(name: string | null | undefined) {
  const payee = paymentPayee(name).replace(/[^a-z0-9]+/gi, " ").trim();
  return BILLING_BRANDS.find(pattern => pattern.test(payee));
}

export function sameBillingBrand(a: string | null | undefined, b: string | null | undefined): boolean {
  const brand = billingBrand(a);
  return !!brand && brand === billingBrand(b);
}

export type DiningSource = "eazydiner" | "district";

export function diningBillingPlatform(name: string | null | undefined): DiningSource | undefined {
  const payee = paymentPayee(name).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (/^(?:eazy\s*diner|payeazy)(?:\s+(?:p|private|pvt|li|limi|limited|ltd|gurgaon|gurugram|in))*$/.test(payee)) return "eazydiner";
  if (/^(?:district(?:\s+(?:pay|dining|by zomato))?|zomato entertainment)(?:\s+(?:p|private|pvt|li|limi|limited|ltd|gurgaon|gurugram|in))*$/.test(payee)) return "district";
}

export function isDiningSource(source: string | undefined): source is DiningSource {
  return source === "eazydiner" || source === "district";
}
