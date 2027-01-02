// The three platform readers, on trimmed copies of the pages as they looked
// on 2 Jan 2027 (same structure and wording; restaurant details made up).

import { describe, expect, it } from "vitest";
import { jsonAfterKey } from "./common";
import { districtListed, parseDistrictPage, sitemapParts } from "./district";
import { parseEazyDinerList } from "./eazydiner";
import { parseSwiggyPage, swiggyListed } from "./swiggy";

// ── District ─────────────────────────────────────────────────────────
function flight(text: string): string {
  return `<script>self.__next_f.push([1,${JSON.stringify(text)}])</script>`;
}

const districtLd = (over: Record<string, unknown> = {}) => `<script type="application/ld+json">${JSON.stringify({
  "@context": "https://schema.org",
  "@graph": [{
    "@type": "Restaurant",
    name: "Copper Pot Cafe",
    servesCuisine: ["Italian", "American"],
    priceRange: "₹1,800 for two",
    address: { "@type": "PostalAddress", streetAddress: "12, 80 Feet Road, Koramangala 4th Block, Bangalore" },
    geo: { "@type": "GeoCoordinates", latitude: 12.9352, longitude: 77.6245 },
    aggregateRating: { ratingValue: 4.4, ratingCount: 900 },
    ...over,
  }, { "@type": "BreadcrumbList" }],
})}</script>`;

const offersFlight = flight(`8:["$","div",null,{"mainSections":{"sections":[{"title":"Offers","type":"OFFERS_SECTION","allOffers":[{"title":"From 7:00 PM, today","subTitle":"12 slots left","offerTitle":"FLAT \\n20% OFF "},{"title":"Lunch","subTitle":"","offerTitle":"Free mocktail"}],"bankOffers":[{"id":"exclusive_offer","items":["This offer cannot be combined with any other offers.","Offer valid on your first dining transaction with a minimum payable amount of ₹1000 or more"],"title":"Flat ₹250 OFF","subTitle":"Exclusive offer"},{"id":"bank_offer1","items":["Offer valid once per customer during the offer period"],"title":"30% OFF for up to ₹1,000 on Premier Credit Cards","subTitle":"Valid on final payable amount of ₹3000 or more"},{"id":"bank_offer2","items":[],"title":"Flat ₹250 OFF","subTitle":"Exclusive offer"}]}]}}]`);

const districtPage = (ld = districtLd(), extra = offersFlight) =>
  `<html><head><title>Copper Pot Cafe | Koramangala, Bangalore | Book Table</title>` +
  `<meta name="geo.placename" content="Koramangala, Bangalore"/>${ld}</head><body>${extra}</body></html>`;

describe("District restaurant page", () => {
  it("reads the restaurant and every offer", () => {
    const r = parseDistrictPage(districtPage());
    expect(r.kind).toBe("ok");
    if (r.kind !== "ok") return;
    expect(r.details).toMatchObject({
      name: "Copper Pot Cafe", area: "Koramangala", lat: 12.9352, lng: 77.6245,
      cuisines: ["Italian", "American"], priceForTwo: 1800, rating: 4.4,
    });
    expect(r.details.offers).toEqual([
      { offer_type: "prebook_pct", booking_type: "prebook", headline: "FLAT 20% OFF", terms: "From 7:00 PM, today · 12 slots left", discount_pct: 20 },
      { offer_type: "prebook_item", booking_type: "prebook", headline: "Free mocktail", terms: "Lunch" },
      { offer_type: "platform_discount", booking_type: "either", headline: "Flat ₹250 OFF",
        terms: "Offer valid on your first dining transaction with a minimum payable amount of ₹1000 or more", min_bill: 1000 },
      { offer_type: "bank_card", booking_type: "either", headline: "30% OFF for up to ₹1,000 on Premier Credit Cards",
        terms: "Valid on final payable amount of ₹3000 or more · Offer valid once per customer during the offer period",
        discount_pct: 30, min_bill: 3000, max_discount: 1000 },
      // bank_offer2 repeats a headline but is a bank offer with no conditions, so it stays.
      { offer_type: "bank_card", booking_type: "either", headline: "Flat ₹250 OFF" },
    ]);
  });

  it("is still a restaurant when it has no offers at all", () => {
    const r = parseDistrictPage(districtPage(districtLd(), ""));
    expect(r.kind === "ok" && r.details.offers).toEqual([]);
  });

  it("calls a page without restaurant data unreadable, never an empty restaurant", () => {
    expect(parseDistrictPage("<html><title>Oops</title></html>")).toEqual({ kind: "unreadable", why: "no restaurant data on the page" });
    expect(parseDistrictPage(districtPage(districtLd({ name: "  " }))).kind).toBe("unreadable");
    expect(parseDistrictPage(`<script type="application/ld+json">{not json</script>`).kind).toBe("unreadable");
  });

  it("drops a position of 0,0 or off the globe", () => {
    const r = parseDistrictPage(districtPage(districtLd({ geo: { latitude: 0, longitude: 0 } })));
    expect(r.kind === "ok" && [r.details.lat, r.details.lng]).toEqual([null, null]);
    const s = parseDistrictPage(districtPage(districtLd({ geo: { latitude: "95", longitude: "77.6" } })));
    expect(s.kind === "ok" && s.details.lat).toBeNull();
  });

  it("finds the area from the title, then the address, when the geo tag is missing", () => {
    const noMeta = districtPage().replace(/<meta name="geo.placename"[^>]*>/, "");
    expect(parseDistrictPage(noMeta).kind === "ok" && (parseDistrictPage(noMeta) as { details: { area: string } }).details.area).toBe("Koramangala");
    const bare = `<html>${districtLd()}</html>`;
    const r = parseDistrictPage(bare);
    expect(r.kind === "ok" && r.details.area).toBe("Koramangala 4th Block");
  });

  it("rejects a rating outside 0–5", () => {
    const r = parseDistrictPage(districtPage(districtLd({ aggregateRating: { ratingValue: 44 } })));
    expect(r.kind === "ok" && r.details.rating).toBeNull();
  });
});

describe("District sitemap", () => {
  it("keeps plain Bangalore restaurant pages only", () => {
    const xml = `<urlset>
      <url><loc>https://www.district.in/dining/bangalore/copper-pot-cafe-koramangala</loc></url>
      <url><loc> https://www.district.in/dining/bangalore/toit-indiranagar/ </loc></url>
      <url><loc>https://www.district.in/dining/ncr/bangalore-vibes-new-delhi</loc></url>
      <url><loc>https://www.district.in/dining/bangalore/x?ref=1</loc></url>
      <url><loc>https://www.district.in/dining/bangalore/menu/photos</loc></url>
    </urlset>`;
    expect(districtListed(xml)).toEqual([
      { platform: "district", externalId: "copper-pot-cafe-koramangala", url: "https://www.district.in/dining/bangalore/copper-pot-cafe-koramangala" },
      { platform: "district", externalId: "toit-indiranagar", url: "https://www.district.in/dining/bangalore/toit-indiranagar" },
    ]);
  });
  it("lists the parts of the index", () => {
    expect(sitemapParts("<sitemapindex><sitemap><loc>https://cdn.district.in/a.xml</loc></sitemap><sitemap><loc>https://cdn.district.in/b.xml</loc></sitemap></sitemapindex>"))
      .toEqual(["https://cdn.district.in/a.xml", "https://cdn.district.in/b.xml"]);
  });
});

// ── Swiggy Dineout ───────────────────────────────────────────────────
function swiggyPage(cards: unknown[], ld = true): string {
  const next = { props: { pageProps: { widgetResponse: { cards: cards.map((card) => ({ card: { card } })) } } } };
  const schema = ld ? `<script type="application/ld+json">${JSON.stringify({ "@type": "Restaurant", name: "Copper Pot Cafe", servesCuisine: ["Continental"], priceRange: "₹1,200 for two" })}</script>` : "";
  return `<html><head>${schema}</head><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(next)}</script></body></html>`;
}

const entity = {
  "@type": "type.googleapis.com/swiggy.presentation.dinersone.v1.EntityInfoWithMasthead",
  info: { name: "Copper Pot Cafe", locationInfo: { lat: 12.93521, long: 77.62448, displayAreaName: "Koramangala" }, ratingsInfo: { value: 4.2 } },
};

const deals = {
  "@type": "type.googleapis.com/swiggy.presentation.dinersone.v1.DealAndOfferInfo",
  dayWiseOfferInfo: [{
    tabsOfferInfo: { offersTab: [
      { tabInfo: { title: "Pre-booking offers" }, tabOffers: { offers: [
        { type: "Pre-Book", title: "Flat 15% off on Total Bill", description: "Available on Fri-Sun with booking fee: ₹25" },
      ] } },
      { tabInfo: { title: "Walk-in offers" }, tabOffers: { offers: [
        { type: "Walk-In", title: "Flat 10% off on Total Bill", description: "Pay your bill on Swiggy" },
      ] } },
    ] },
    addOnOffer: { offers: [
      { title: "Cashback ₹130", description: "use PAYTMNEW", secondarySubtext: { title: "Use coupon code PAYTMNEW | Avail on final payable amount of ₹99 or more" },
        tnc: { texts: ["Offer is not applicable on transactions made via RuPay Credit Cards on UPI"] } },
      { title: "Flat 10% off*", description: "use HDFCINFINIA",
        tnc: { texts: ["User will get a maximum discount of ₹500 per transaction", "Offer is available only for HDFC Bank Infinia Credit Cardholders"] } },
      { title: "Flat ₹100 off", description: "use DINE100", secondarySubtext: { title: "On bills above ₹1,500" }, tnc: { texts: ["Once per user"] } },
    ] },
  }, {
    // The next day repeats the same offer: it counts once.
    tabsOfferInfo: { offersTab: [{ tabInfo: { title: "Pre-booking offers" }, tabOffers: { offers: [
      { type: "Pre-Book", title: "Flat 15% off on Total Bill", description: "Available on Fri-Sun with booking fee: ₹25" },
    ] } }] },
  }],
};

describe("Swiggy Dineout restaurant page", () => {
  it("reads the restaurant, its booking and walk-in offers, and the add-ons", () => {
    const r = parseSwiggyPage(swiggyPage([{ "@type": "x.BreadCrumb" }, entity, deals]));
    expect(r.kind).toBe("ok");
    if (r.kind !== "ok") return;
    expect(r.details).toMatchObject({ name: "Copper Pot Cafe", area: "Koramangala", lat: 12.93521, lng: 77.62448, cuisines: ["Continental"], priceForTwo: 1200, rating: 4.2 });
    expect(r.details.offers.map((o) => [o.offer_type, o.booking_type, o.headline, o.discount_pct ?? null, o.min_bill ?? null])).toEqual([
      ["prebook_pct", "prebook", "Flat 15% off on Total Bill", 15, null],
      ["platform_discount", "walkin", "Flat 10% off on Total Bill", 10, null],
      // Fine print that names cards the offer excludes does not make it a card offer.
      ["addon_cashback", "either", "Cashback ₹130", null, 99],
      ["bank_card", "either", "Flat 10% off", 10, null],
      ["addon_coupon", "either", "Flat ₹100 off", null, 1500],
    ]);
  });

  it("is a restaurant with no offers when the offer card is missing", () => {
    const r = parseSwiggyPage(swiggyPage([entity]));
    expect(r.kind === "ok" && r.details.offers).toEqual([]);
  });

  it("is unreadable without page data or without the restaurant card", () => {
    expect(parseSwiggyPage("<html></html>")).toEqual({ kind: "unreadable", why: "no page data" });
    expect(parseSwiggyPage(swiggyPage([deals])).kind).toBe("unreadable");
  });

  it("calls a page with no restaurant response gone, as Swiggy shows a closed id", () => {
    const next = { props: { pageProps: { isMobile: false, errorCode: null } } };
    expect(parseSwiggyPage(`<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(next)}</script>`)).toEqual({ kind: "gone" });
  });

  it("reads the newer response shape with a success wrapper", () => {
    const next = { props: { pageProps: { widgetResponse: { success: { cards: [{ card: { card: entity } }] } } } } };
    const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(next)}</script>`;
    expect(parseSwiggyPage(html).kind).toBe("ok");
  });
});

describe("Swiggy Dineout sitemap", () => {
  it("keeps one Bangalore Dineout page per restaurant id", () => {
    const xml = `<urlset>
      <url><loc>https://www.swiggy.com/restaurants/bangalore/koramangala/copper-pot-cafe-2-0-834227/dineout</loc></url>
      <url><loc>https://www.swiggy.com/restaurants/bangalore/koramangala/copper-pot-cafe-2-0-834227/dineout/photos</loc></url>
      <url><loc>https://www.swiggy.com/restaurants/bangalore/koramangala/copper-pot-cafe-2-0-834227/dineout/menu</loc></url>
      <url><loc>https://www.swiggy.com/restaurants/bangalore/hsr/copper-pot-cafe-hsr-834227/dineout</loc></url>
      <url><loc>https://www.swiggy.com/restaurants/mumbai/bandra-west/copper-pot-cafe-111/dineout</loc></url>
      <url><loc>https://www.swiggy.com/restaurants/bangalore/jayanagar/no-id-here/dineout</loc></url>
    </urlset>`;
    expect(swiggyListed(xml)).toEqual([
      { platform: "swiggy", externalId: "834227", url: "https://www.swiggy.com/restaurants/bangalore/koramangala/copper-pot-cafe-2-0-834227/dineout" },
    ]);
  });
});

// ── EazyDiner ────────────────────────────────────────────────────────
function eazyPage(items: unknown[], meta: Record<string, unknown> = { current_page: 3, last_page: 221 }): string {
  const next = { props: { pageProps: { listing: { data: { data: items, meta } } } } };
  return `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(next)}</script>`;
}

const eazyItem = (over: Record<string, unknown> = {}) => ({
  code: "bengaluru/copper-pot-cafe-koramangala-335555", name: "Copper Pot Cafe", location: "Koramangala, South Bengaluru",
  restaurant_area: "koramangala", lat: 12.9353, lng: 77.6246, cost_for_two: "₹1,500 for two", cuisines: "Italian, Cafe",
  user_reviews: { avg_rating: 4.6 }, deal: { title: "25% Off :Payeazy", bucket_code: "payeazy", type: "alacarte" }, ...over,
});

describe("EazyDiner listing page", () => {
  it("reads each restaurant with its deal and the page count", () => {
    const page = parseEazyDinerList(eazyPage([
      eazyItem(),
      eazyItem({ code: "bengaluru/grill-house-hsr-1", name: "Grill House", location: "", deal: { title: "Flat 20% Off", bucket_code: "deal", type: "alacarte" } }),
      eazyItem({ code: "bengaluru/buffet-barn-2", name: "Buffet Barn", deal: { title: "Lunch buffet at ₹799", type: "buffet" } }),
      eazyItem({ code: "bengaluru/no-deal-3", name: "No Deal", deal: { title: "More Deals" } }),
      eazyItem(), // an advert repeats a restaurant already on the page
      eazyItem({ code: "", name: "Nameless" }),
    ]));
    expect(page.page).toBe(3);
    expect(page.lastPage).toBe(221);
    expect(page.restaurants.map((r) => r.externalId)).toEqual(["copper-pot-cafe-koramangala-335555", "grill-house-hsr-1", "buffet-barn-2", "no-deal-3"]);
    expect(page.restaurants[0]).toEqual({
      platform: "eazydiner", externalId: "copper-pot-cafe-koramangala-335555",
      url: "https://www.eazydiner.com/bengaluru/copper-pot-cafe-koramangala-335555",
      details: { name: "Copper Pot Cafe", area: "Koramangala", lat: 12.9353, lng: 77.6246, cuisines: ["Italian", "Cafe"], priceForTwo: 1500, rating: 4.6,
        offers: [{ offer_type: "payeazy", booking_type: "walkin", headline: "25% Off with PayEazy", discount_pct: 25 }] },
    });
    expect(page.restaurants[1].details).toMatchObject({ area: "Koramangala", offers: [{ offer_type: "restaurant_discount", booking_type: "prebook", discount_pct: 20 }] });
    expect(page.restaurants[2].details!.offers[0]).toMatchObject({ offer_type: "buffet" });
    expect(page.restaurants[3].details!.offers).toEqual([]);
  });

  it("returns nothing, not an error, for a page past the end or a changed layout", () => {
    expect(parseEazyDinerList(eazyPage([]))).toEqual({ page: 3, lastPage: 221, restaurants: [] });
    expect(parseEazyDinerList("<html></html>")).toEqual({ page: null, lastPage: null, restaurants: [] });
  });
});

describe("jsonAfterKey", () => {
  it("skips a key whose value is not a list or object, and handles brackets inside strings", () => {
    const text = `{"allOffers":null,"x":1,"allOffers":[{"t":"a ] tricky \\" one"}]}`;
    expect(jsonAfterKey(text, "allOffers")).toEqual([{ t: "a ] tricky \" one" }]);
    expect(jsonAfterKey(`{"allOffers":[{"broken"`, "allOffers")).toBeUndefined();
  });
});
