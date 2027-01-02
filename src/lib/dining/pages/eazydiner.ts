// EazyDiner — its Bangalore listing pages.
//
// Checked 2 Jan 2027, signed out: www.eazydiner.com/bengaluru/restaurants?page=N
// (about 220 pages of ten) carries, for every restaurant, its name, area, map
// position, price for two, cuisines and its headline deal. So the listing
// pages alone refresh EazyDiner, with no visit to each restaurant. The bank
// coupons on a restaurant's own page are EazyDiner-wide, not the restaurant's.
// EazyDiner's API host (force.eazydiner.com) is closed to robots, so it is never used.

import { asArray, asNumber, at, cuisineList, nextData, validGeo } from "./common";
import { cleanText, priceForTwoIn, uniqueOffers, withAmounts } from "../offers";
import type { ListedRestaurant, ScrapedOffer } from "../types";

export const eazyDinerListUrl = (page: number) => `https://www.eazydiner.com/bengaluru/restaurants?page=${page}`;

export interface EazyDinerListPage {
  page: number | null;
  lastPage: number | null;
  restaurants: ListedRestaurant[];
}

function titleCase(s: string): string {
  return s.split(/[-_\s]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join(" ");
}

function dealOffer(deal: Record<string, unknown> | undefined): ScrapedOffer | null {
  const title = cleanText(deal?.title);
  if (!title || /^more deals$/i.test(title)) return null;
  const bucket = cleanText(deal?.bucket_code).toLowerCase();
  const kind = cleanText(deal?.type).toLowerCase();
  const headline = title.replace(/\s*:\s*payeazy\s*$/i, " with PayEazy").replace(/\s*:\s*/g, " · ");
  if (bucket === "payeazy" || /payeazy/i.test(title)) {
    return { offer_type: "payeazy", booking_type: "walkin", headline };
  }
  if (kind === "buffet" || /buffet/i.test(title)) {
    return { offer_type: "buffet", booking_type: "prebook", headline };
  }
  return { offer_type: "restaurant_discount", booking_type: "prebook", headline };
}

export function parseEazyDinerList(html: string): EazyDinerListPage {
  const data = nextData(html);
  const listing = at(data, "props", "pageProps", "listing", "data");
  const meta = (at(listing, "meta") ?? {}) as Record<string, unknown>;
  const seen = new Set<string>();
  const restaurants: ListedRestaurant[] = [];

  for (const raw of asArray(at(listing, "data"))) {
    const r = raw as Record<string, unknown>;
    const code = cleanText(r.code || r.res_code);
    const slug = code.replace(/^bengaluru\//, "");
    const name = cleanText(r.name);
    if (!slug || !name || slug.includes("/") || seen.has(slug)) continue;
    seen.add(slug);
    const place = validGeo(asNumber(r.lat), asNumber(r.lng));
    const area = cleanText(r.location).split(",")[0]?.trim() || (r.restaurant_area ? titleCase(String(r.restaurant_area)) : "");
    const rating = asNumber(at(r, "user_reviews", "avg_rating"));
    const offer = dealOffer(r.deal as Record<string, unknown> | undefined);
    restaurants.push({
      platform: "eazydiner",
      externalId: slug,
      url: `https://www.eazydiner.com/bengaluru/${slug}`,
      details: {
        name,
        area: area || null,
        lat: place?.lat ?? null,
        lng: place?.lng ?? null,
        cuisines: cuisineList(r.cuisines),
        priceForTwo: priceForTwoIn(r.cost_for_two),
        rating: rating != null && rating > 0 && rating <= 5 ? rating : null,
        offers: uniqueOffers(offer ? [withAmounts(offer)] : []),
      },
    });
  }

  return { page: asNumber(meta.current_page), lastPage: asNumber(meta.last_page), restaurants };
}
