// District (dining out, formerly Zomato's) — its restaurant list and restaurant pages.
//
// Checked 2 Jan 2027, signed out, as any visitor sees them:
// - The list is District's published sitemap: an index at cdn.district.in whose
//   parts list every restaurant page in India; Bangalore pages are
//   www.district.in/dining/bangalore/<slug>.
// - A restaurant page carries schema.org data (name, address, map position,
//   cuisines, price for two, rating) and, in its page data, the "Offers"
//   section: `allOffers` (book-ahead deals) and `bankOffers` (money off when
//   the bill is paid through District, some for one bank's cards).
// District's robots.txt blocks any address with a "?", so pages are only ever
// read at their plain address.

import { asArray, asNumber, cuisineList, flightText, jsonAfterKey, jsonLdRestaurant, validGeo } from "./common";
import { cleanText, mentionsBank, priceForTwoIn, uniqueOffers, withAmounts } from "../offers";
import type { ListedRestaurant, PageResult, ScrapedOffer } from "../types";

export const DISTRICT_SITEMAP_INDEX = "https://cdn.district.in/sitemap/sitemap-dining.xml";

const BLR_PAGE = /^https:\/\/www\.district\.in\/dining\/bangalore\/([a-z0-9][a-z0-9-]*)\/?$/;

/** The parts of the sitemap index, in order. */
export function sitemapParts(indexXml: string): string[] {
  return [...indexXml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]);
}

/** Bangalore restaurant pages named in one sitemap part. */
export function districtListed(partXml: string): ListedRestaurant[] {
  const out: ListedRestaurant[] = [];
  for (const m of partXml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) {
    const page = m[1].match(BLR_PAGE);
    if (page) out.push({ platform: "district", externalId: page[1], url: `https://www.district.in/dining/bangalore/${page[1]}` });
  }
  return out;
}

/** "Smoke House Deli | Indiranagar, Bangalore | Book Table" or the geo meta tag → "Indiranagar". */
function areaOf(html: string, streetAddress: string): string | null {
  const meta = html.match(/<meta[^>]+name="geo\.placename"[^>]+content="([^"]+)"/i)?.[1];
  const title = html.match(/<title>[^|<]*\|\s*([^|<]+?)\s*\|/i)?.[1];
  const source = meta ?? title ?? "";
  const first = decodeEntities(source).split(",")[0]?.trim();
  if (first && !/^(bangalore|bengaluru)$/i.test(first)) return first;
  const parts = streetAddress.split(",").map((p) => p.trim()).filter(Boolean);
  return parts.length >= 2 ? parts[parts.length - 2] : null;
}

function decodeEntities(s: string): string {
  return s.replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, "\"");
}

// District's subtitles name the kind of offer; only real conditions are worth keeping.
const GENERIC_SUBTITLE = /^(bank offer|exclusive offer|offer|additional offers?)$/i;

function districtOffers(flight: string): ScrapedOffer[] {
  const offers: ScrapedOffer[] = [];

  for (const item of asArray(jsonAfterKey(flight, "allOffers"))) {
    const o = item as Record<string, unknown>;
    const headline = cleanText(o.offerTitle);
    if (!headline) continue;
    const when = [cleanText(o.title), cleanText(o.subTitle)].filter(Boolean).join(" · ");
    offers.push({
      offer_type: /\d\s?%/.test(headline) ? "prebook_pct" : "prebook_item",
      booking_type: "prebook",
      headline,
      terms: when || undefined,
    });
  }

  for (const item of asArray(jsonAfterKey(flight, "bankOffers"))) {
    const o = item as Record<string, unknown>;
    const headline = cleanText(o.title);
    if (!headline) continue;
    const sub = cleanText(o.subTitle);
    const details = asArray(o.items).map(cleanText).filter(Boolean);
    const money = details.find((d) => /₹|minimum|min\.|once|per (card|user)|valid (on|till)|only on/i.test(d) && !/cannot be combined|no role to play|T&Cs? may apply|discretion/i.test(d));
    const terms = [GENERIC_SUBTITLE.test(sub) ? "" : sub, money ?? ""].filter(Boolean).join(" · ");
    const isBank = String(o.id ?? "").startsWith("bank_offer") || mentionsBank(`${headline} ${sub}`);
    offers.push({
      offer_type: isBank ? "bank_card" : "platform_discount",
      booking_type: "either",
      headline,
      terms: terms || undefined,
    });
  }

  return uniqueOffers(offers.map(withAmounts));
}

export function parseDistrictPage(html: string): PageResult {
  const ld = jsonLdRestaurant(html);
  if (!ld) return { kind: "unreadable", why: "no restaurant data on the page" };
  const name = cleanText(ld.name);
  if (!name) return { kind: "unreadable", why: "restaurant has no name" };

  const geo = (ld.geo ?? {}) as Record<string, unknown>;
  const place = validGeo(asNumber(geo.latitude), asNumber(geo.longitude));
  const address = (ld.address ?? {}) as Record<string, unknown>;
  const rating = asNumber((ld.aggregateRating as Record<string, unknown> | undefined)?.ratingValue);

  return {
    kind: "ok",
    details: {
      name,
      area: areaOf(html, cleanText(address.streetAddress)),
      lat: place?.lat ?? null,
      lng: place?.lng ?? null,
      cuisines: cuisineList(ld.servesCuisine),
      priceForTwo: priceForTwoIn(ld.priceRange),
      rating: rating != null && rating > 0 && rating <= 5 ? rating : null,
      offers: districtOffers(flightText(html)),
    },
  };
}
