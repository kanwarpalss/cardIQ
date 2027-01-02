// What the Dining refresh reads from each platform, in one shape.
//
// District replaced Zomato for dining out (KP, 2 Jan 2027): there is no
// "zomato" platform any more. Labels and colours live in `PLATFORM_META`,
// the one home for how a platform is named on screen.

export type Platform = "district" | "swiggy" | "eazydiner";

export const PLATFORMS: Platform[] = ["district", "swiggy", "eazydiner"];

export const PLATFORM_META: Record<Platform, { label: string; long: string; color: string; bg: string }> = {
  district:  { label: "District",  long: "District",       color: "#7c3aed", bg: "rgba(124,58,237,0.10)" },
  swiggy:    { label: "Swiggy",    long: "Swiggy Dineout", color: "#ea580c", bg: "rgba(234,88,12,0.10)" },
  eazydiner: { label: "EazyDiner", long: "EazyDiner",      color: "#16a34a", bg: "rgba(22,163,74,0.10)" },
};

export function isPlatform(value: unknown): value is Platform {
  return typeof value === "string" && (PLATFORMS as string[]).includes(value);
}

export type OfferType =
  | "prebook_pct"          // % off when the table is booked ahead (District, Swiggy)
  | "prebook_item"         // something free when booked ahead (District)
  | "platform_discount"    // the platform's own money off on the bill (District "Exclusive offer")
  | "bank_card"            // needs a particular bank's card
  | "addon_coupon"         // a coupon code anyone can use (Swiggy add-on)
  | "addon_cashback"       // cashback from a wallet or UPI app (Swiggy add-on)
  | "payeazy"              // EazyDiner: pay the bill in the app
  | "restaurant_discount"  // EazyDiner: the restaurant's own deal
  | "buffet";              // a buffet package

export type BookingType = "prebook" | "walkin" | "either";

export interface ScrapedOffer {
  offer_type: OfferType;
  booking_type: BookingType;
  headline: string;
  /** Short conditions in the platform's words: minimum bill, days, code. */
  terms?: string;
  discount_pct?: number;
  min_bill?: number;
  max_discount?: number;
}

/** A restaurant as one platform shows it, read from its own page or list. */
export interface PageDetails {
  name: string;
  area: string | null;
  lat: number | null;
  lng: number | null;
  cuisines: string[];
  priceForTwo: number | null;
  rating: number | null;
  offers: ScrapedOffer[];
}

export type PageResult =
  | { kind: "ok"; details: PageDetails }
  /** The page loaded but did not hold what the reader expects: a layout change, not a closed restaurant. */
  | { kind: "unreadable"; why: string }
  /** The platform answered for the address but has no restaurant there any more. */
  | { kind: "gone" };

/** One restaurant named in a platform's own list (sitemap or listing page). */
export interface ListedRestaurant {
  platform: Platform;
  externalId: string;
  url: string;
  /** EazyDiner's listing pages carry the whole restaurant, so no page visit is needed. */
  details?: PageDetails;
}
