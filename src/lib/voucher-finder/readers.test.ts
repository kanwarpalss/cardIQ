import { describe, expect, it, vi } from "vitest";
import { emptyCatalogue, voucherListing, type VoucherDetails } from "./catalog";
import { voucherFacts } from "./comparison";
import { catalogueCrawler, emptyRefresh } from "./refresh";
import { readVoucherDetail, URLS } from "./sources";

const start = Date.UTC(2027, 0, 2, 10), day = 86_400_000;
const nextPage = (props: unknown) => `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: props } })}</script>`;
const method = (pg_name: string, pg_discount: unknown) => ({ pg_name, pg_discount });
const gyftrPage = (slug: string, methods: unknown[], products: unknown[] = [{ mrp: 500, stock_left: 0 }, { mrp: 1000, stock_left: 6 }]) => nextPage({ reduxState: { brandInfo: {
  brandDetailStore: { brand_name: "Sample", slug, redemption_type: "B" }, brandPgListStore: methods, productDetailStore: products } } });
const gyftr = voucherListing("gyftr", "sample", "Sample", "catalogue");

describe("Gyftr's product page", () => {
  it("never calls an amount sold out from the left-over number Gyftr sends with vouchers it is selling", () => {
    const { details } = readVoucherDetail(gyftr, gyftrPage("sample", []));
    expect(details.amounts).toEqual([{ value: 500 }, { value: 1000 }]);
  });

  it("gives the discount for each way to pay, best first, and leaves out the ways that save nothing", () => {
    const { details } = readVoucherDetail(gyftr, gyftrPage("sample", [
      method("Credit Card", 3), method("UPI", "4"), method("Net Banking", 3), method("MobiKwik", 0), method("e-Pay", 4), method("Amazon Pay", null), method("Debit Card", 300)]));
    expect(details.offers).toEqual([
      { kind: "upfront", label: "4% off", pay: ["UPI", "e-Pay"] }, { kind: "upfront", label: "3% off", pay: ["Credit Card", "Net Banking"] }]);
    expect(readVoucherDetail(gyftr, gyftrPage("sample", [method("UPI", 0)])).details.offers).toEqual([]);
  });

  it("keeps the rules in whole sentences, once each, and marks one too long to show as cut", () => {
    const rules = (html: string) => readVoucherDetail(gyftr, gyftrPage("sample", []).replace('"redemption_type"', `"important_instruction":${JSON.stringify(html)},"redemption_type"`)).details.restrictions;
    expect(rules(`<ul><li>Multiple Gift Vouchers <b>CAN</b> be used in one bill</li><li>${"Long ".repeat(70)}</li><li>Multiple Gift Vouchers CAN be used in one bill</li><li>Gift Vouchers CANNOT be used for Meal Combos.</</li></ul>`))
      .toMatch(/^Multiple Gift Vouchers CAN be used in one bill\. (?:Long )+Long… Gift Vouchers CANNOT be used for Meal Combos\.$/);
    expect(rules("")).toBeUndefined();
  });

  it("says when paying by card costs extra", () => {
    const page = (charge: number) => gyftrPage("sample", [{ ...method("Credit Card", 0), processing_charge_apply: "Y" }, { ...method("UPI", 1), processing_charge_apply: "N" }]).replace('"redemption_type"', `"processing_charge":${charge},"redemption_type"`);
    expect(readVoucherDetail(gyftr, page(1)).details.fee).toBe("Gyftr adds a processing charge if you pay by Credit Card");
    expect(readVoucherDetail(gyftr, page(0)).details.fee).toBeUndefined();
  });
});

describe("where a Woohoo card works", () => {
  const works = (terms: string, notes = "") => {
    const product = { name: "Sample", relativeUrl: "sample-gift-card", sku: "S", type: "DIGITAL", tnc: { content: terms }, importantInstructions: notes, price: { type: "RANGE", min: 100, max: 500, currency: { code: "INR" } } };
    return readVoucherDetail(voucherListing("woohoo", "sample-gift-card", "Sample", "index"),
      `<script>window.__INITIAL_STATE = ${JSON.stringify({ appReducer: { product } })};</script>`).details.redemption;
  };
  // The wording Woohoo's pages use, with made-up shops.
  it.each([
    ["Online and in store", "Gift Cards can be redeemed at Sample India’s website, app or in any Sample store within India."],
    ["Online and in store", "Ltd. and can be redeemed at participating Sample stores in India and on the Sample website/app. More than one E-Gift Card can be used in one bill in stores."],
    ["Online and in store", "The gift card/voucher can be redeemed for the products available on www.sample.in or Sample India App and exclusive brand stores (EBOs)."],
    ["Online", "This e-Gift card is valid on all products and can be redeemed online at www.sample.in only."],
    ["Online", "Gift cards CAN be used at all Listed Outlets. E-Gift Cards are redeemable only through online stores and apps of sample.com. E-Gift Cards cannot be redeemed at the physical / brick and mortar stores of Sample."],
    ["Online", "The gift card can only be redeemed on the Sample app."],
    ["Online", "Can be redeemed online at www.sample.com or on the Sample Android app. Flights are not redeemable offline."],
    ["In store", "<p>Gift cards are ACCEPTED at all Listed Outlets.</p><p>This eGift Card can used at our offline stores only.</p>"],
    ["In store", "Gift cards can be redeemed across all exclusive Sample stores. Gift cards cannot be redeemed online."],
    ["In store", "The Gift Card can be redeemed only at Sample stores across India and is not valid for online purchases or use at cafes within Sample."],
    ["In store", "Gift Vouchers CANNOT be used online. Gift Vouchers CAN be used at all Listed Outlets on storelocator.sample.com/Retail"],
    ["In store", "The Gift Card is valid on all jewellery products except coins, at the participating Sample showrooms in India. For balance enquiry visit www.sample.in."],
    ["In store", "This card cannot be used at the stores located in airports. It can be redeemed at all Sample stores."],
    ["Online and in store", "Redeem at Sample stores or online at www.sample.in. Gift cards are not valid on online sale items."],
    ["Online and in store", "Gift cards can be redeemed online and offline."],
    ["Online and in store", "Can be redeemed at all Sample cinemas and online at samplecinemas.com."],
    [undefined, "The card is valid for 1 year from the date of purchase on woohoo.in."],
    ["In store", "The card can be used at Sample stores. Discounts are not applicable on online orders."],
    ["In store", "Valid at Sample stores across India.In case of a used card call us."],
    [undefined, "For balance enquiry www.sample.in / nearest stores. For any assistance, call customer care or write to support@sample.in."],
    [undefined, "The gift card is not a legal tender. This card cannot be exchanged for cash."],
    [undefined, ""],
  ])("%s: %s", (expected, terms) => expect(works(terms)).toBe(expected));

  const offers = (campaign: object, action: object = { type: "DISCOUNT_WITH_COUPON", valueType: "PERCENTAGE", value: 10 }) => {
    const product = { name: "Sample", relativeUrl: "sample-gift-card", campaigns: [{ startDate: "2026-01-01", endDate: "2028-01-01", actions: [action], ...campaign }], price: { type: "RANGE", min: 100, max: 500, currency: { code: "INR" } } };
    return readVoucherDetail(voucherListing("woohoo", "sample-gift-card", "Sample", "index"),
      `<script>window.__INITIAL_STATE = ${JSON.stringify({ appReducer: { product } })};</script>`).details.offers;
  };
  it("keeps an offer's catches however long its terms are", () => {
    expect(offers({ description: `Pay using UPI. Only for new users. ${"More words. ".repeat(60)}` })?.[0].terms).toMatch(/^Pay using UPI\. Only for new users\./);
  });
  it("doesn't turn a discount into cashback because it can't be joined with a cashback offer", () => {
    expect(offers({ description: "Pay using UPI. Cannot be clubbed with any cashback offer." })).toMatchObject([{ kind: "upfront", label: "10% off" }]);
  });

  it("reads the short notes as well as the long terms", () => {
    expect(works("This card cannot be exchanged for cash.", "<ul><li>Redeemable at all Sample outlets.</li></ul>")).toBe("In store");
  });
});

describe("re-reading pages when a reader learns something new", () => {
  const save = async () => {};
  const readBefore = (details: VoucherDetails) => ({ ...gyftr, details: { checkedAt: new Date(start - day).toISOString(), ...details } });

  it("reads an already checked page once more, then leaves it for the usual month", async () => {
    const state = emptyRefresh(), catalogue = emptyCatalogue();
    catalogue.stores.gyftr = { rows: [readBefore({ amounts: [{ value: 500, stock: "sold out" }] })] };
    const fetchPage = vi.fn(async () => new Response(gyftrPage("sample", [method("UPI", 4)])));
    await catalogueCrawler(state, fetchPage, 0, () => start).refreshDetails(catalogue, 10, save);
    expect(catalogue.stores.gyftr.rows[0].details).toMatchObject({ amounts: [{ value: 500 }, { value: 1000 }], offers: [{ label: "4% off", pay: ["UPI"] }] });
    await catalogueCrawler(state, fetchPage, 0, () => start + 5 * day).refreshDetails(catalogue, 10, save);
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  const map = `<urlset>${Array.from({ length: 120 }, (_, i) => `<url><loc>https://www.gyftr.com/${i ? `brand-${i}` : "sample"}</loc></url>`).join("")}</urlset>`;
  const offersPage = (discount: number | undefined) => nextPage({ disBrandData: Array.from({ length: 40 }, (_, i) => ({ slug: i ? `brand-${i}` : discount === undefined ? "other" : "sample", brand_name: "Sample", totalDis: i ? 5 : discount, offer_type: "DISCOUNT", coupon_code: "OFFERS" })) });
  const nightly = async (discount: number | undefined) => {
    const old = { rows: [readBefore({ offers: [{ kind: "upfront", label: "4% off", pay: ["UPI"] }, { kind: "upfront", label: "3% off", pay: ["Credit Card"] }] })] };
    const next = await catalogueCrawler(emptyRefresh(), async input => new Response(input === URLS.gyftrMap ? map : offersPage(discount)), 0, () => start).refreshStore("gyftr", old);
    expect(next.error).toBeUndefined();
    return next.rows.find(row => row.id === "sample")!.details!;
  };

  it("keeps each payment method's discount while Gyftr's nightly list still shows the same best one", async () => {
    expect(await nightly(4)).toMatchObject({ offers: [{ label: "4% off", pay: ["UPI"] }, { label: "3% off", pay: ["Credit Card"] }] });
    expect((await nightly(4)).stale).toBeUndefined();
  });

  it("drops them and reads the page again when the nightly list moves or stops listing the voucher", async () => {
    expect(await nightly(6)).toMatchObject({ stale: true, offers: [{ label: "Up to 6% off" }] });
    expect(await nightly(0)).toMatchObject({ stale: true, offers: [] });
    const gone = await nightly(undefined);
    expect(gone).toMatchObject({ stale: true, offers: undefined });
    expect(voucherFacts({ ...gyftr, evidence: "index", details: gone }, start).money.value).toBe("Not checked");
  });

  it("keeps the saved discounts on a night Gyftr's list can't be read", async () => {
    const old = { rows: [readBefore({ offers: [{ kind: "upfront", label: "4% off", pay: ["UPI"] }] })] };
    const next = await catalogueCrawler(emptyRefresh(), async input => input === URLS.gyftrMap ? new Response(map) : new Response("", { status: 500 }), 0, () => start).refreshStore("gyftr", old);
    expect(next.error).toBeTruthy();
    expect(next.rows.find(row => row.id === "sample")).toMatchObject({ evidence: "catalogue", details: { offers: [{ label: "4% off" }] } });
    expect(next.rows.find(row => row.id === "sample")?.details?.stale).toBeUndefined();
  });
});
