// Swiggy Dineout — its restaurant list and restaurant pages.
//
// Checked 2 Jan 2027, signed out:
// - The list is Swiggy's published Dineout sitemap (gzipped index of gzipped
//   parts). Bangalore pages are
//   www.swiggy.com/restaurants/bangalore/<area>/<slug>-<id>/dineout; the
//   trailing number is Swiggy's restaurant id.
// - A restaurant page's data holds an "EntityInfoWithMasthead" card (name,
//   area, map position, rating) and a "DealAndOfferInfo" card: tabs of
//   pre-booking and walk-in offers, then "add-on" offers (coupon codes,
//   cashback, bank cards). Cuisines and price for two come from its
//   schema.org block.

import { asArray, asNumber, at, cuisineList, jsonLdRestaurant, nextData, validGeo } from "./common";
import { cleanText, mentionsBank, priceForTwoIn, uniqueOffers, withAmounts } from "../offers";
import type { ListedRestaurant, PageResult, ScrapedOffer } from "../types";

export const SWIGGY_SITEMAP_INDEX = "https://www.swiggy.com/dineout/sitemap/sitemap.xml.gz";

const BLR_PAGE = /<loc>\s*(https:\/\/www\.swiggy\.com\/restaurants\/bangalore\/[^/<\s]+\/[^/<\s]*-(\d+)\/dineout)\s*<\/loc>/g;

/** Bangalore Dineout pages in one (already unzipped) sitemap part, one per restaurant id. */
export function swiggyListed(partXml: string): ListedRestaurant[] {
  const seen = new Set<string>();
  const out: ListedRestaurant[] = [];
  for (const m of partXml.matchAll(BLR_PAGE)) {
    if (seen.has(m[2])) continue;
    seen.add(m[2]);
    out.push({ platform: "swiggy", externalId: m[2], url: m[1] });
  }
  return out;
}

type Card = Record<string, unknown>;

function cards(data: Record<string, unknown>): Card[] {
  const response = at(data, "props", "pageProps", "widgetResponse");
  const list = at(response, "cards") ?? at(response, "success", "cards");
  return asArray(list).map((c) => at(c, "card", "card")).filter((c): c is Card => !!c && typeof c === "object");
}

const typeOf = (card: Card) => String(card["@type"] ?? "");

function swiggyOffers(deals: Card | undefined): ScrapedOffer[] {
  if (!deals) return [];
  const offers: ScrapedOffer[] = [];
  for (const day of asArray(deals.dayWiseOfferInfo)) {
    for (const tab of asArray(at(day, "tabsOfferInfo", "offersTab"))) {
      const walkIn = /walk/i.test(cleanText(at(tab, "tabInfo", "title")));
      for (const item of asArray(at(tab, "tabOffers", "offers"))) {
        const o = item as Record<string, unknown>;
        const headline = cleanText(o.title) || cleanText(at(o, "textInfo", "info"));
        if (!headline) continue;
        const isWalkIn = walkIn || /walk/i.test(cleanText(o.type));
        offers.push({
          offer_type: isWalkIn ? "platform_discount" : /\d\s?%/.test(headline) ? "prebook_pct" : "prebook_item",
          booking_type: isWalkIn ? "walkin" : "prebook",
          headline,
          terms: cleanText(o.description) || undefined,
        });
      }
    }
    for (const item of asArray(at(day, "addOnOffer", "offers"))) {
      const o = item as Record<string, unknown>;
      const headline = cleanText(o.title).replace(/\*+$/, "").trim();
      if (!headline) continue;
      const code = cleanText(o.description);
      const condition = cleanText(at(o, "secondarySubtext", "title"));
      const fine = asArray(at(o, "tnc", "texts")).map(cleanText);
      // Fine print often names cards an offer does NOT cover ("not applicable on RuPay
      // credit cards"), so only the offer's own words, or a line limiting it to a bank's
      // cards, make it a card offer.
      const cardOnly = mentionsBank(`${headline} ${code} ${condition}`)
        || fine.some((t) => /\b(only|exclusively)\b[^.]{0,40}\b(for|on|with|to)\b[^.]{0,60}\b(bank|credit card|debit card|cardholders?)\b/i.test(t));
      offers.push({
        offer_type: /cashback/i.test(headline) ? "addon_cashback" : cardOnly ? "bank_card" : "addon_coupon",
        booking_type: "either",
        headline,
        terms: (condition || code) || undefined,
      });
    }
  }
  return uniqueOffers(offers.map(withAmounts));
}

export function parseSwiggyPage(html: string): PageResult {
  const data = nextData(html);
  if (!data) return { kind: "unreadable", why: "no page data" };
  // For an id it no longer has, Swiggy still answers 200, with a page that holds no
  // restaurant response at all (checked 2 Jan 2027).
  if (at(data, "props", "pageProps") && at(data, "props", "pageProps", "widgetResponse") == null) return { kind: "gone" };
  const all = cards(data);
  const entity = all.find((c) => typeOf(c).endsWith("EntityInfoWithMasthead"));
  const info = (entity?.info ?? {}) as Record<string, unknown>;
  const name = cleanText(info.name);
  if (!name) return { kind: "unreadable", why: "no restaurant card on the page" };

  const location = (info.locationInfo ?? {}) as Record<string, unknown>;
  const place = validGeo(asNumber(location.lat), asNumber(location.long ?? location.lng));
  const ld = jsonLdRestaurant(html);
  const rating = asNumber(at(info, "ratingsInfo", "value"));

  return {
    kind: "ok",
    details: {
      name,
      area: cleanText(location.displayAreaName) || null,
      lat: place?.lat ?? null,
      lng: place?.lng ?? null,
      cuisines: cuisineList(ld?.servesCuisine),
      priceForTwo: priceForTwoIn(ld?.priceRange),
      rating: rating != null && rating > 0 && rating <= 5 ? rating : null,
      offers: swiggyOffers(all.find((c) => typeOf(c).endsWith("DealAndOfferInfo"))),
    },
  };
}
