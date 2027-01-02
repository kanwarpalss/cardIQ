import { describe, expect, it, vi } from "vitest";
import { brandSearch, emptyCatalogue, findVouchers, voucherListing, voucherSlug, type VoucherListing } from "./catalog";
import { catalogueCrawler, emptyRefresh } from "./refresh";
import { parseIshopFaq, parseSitemap, parseWoohoo, readVoucherDetail, URLS } from "./sources";
import { activeVoucherOffers, voucherFacts } from "./comparison";

const start = Date.UTC(2026, 11, 20, 10), day = 86_400_000;
const rewards = (row: VoucherListing, on = "2027-01-02") => voucherFacts(row, Date.parse(`${on}T12:00:00+05:30`)).rewards;
const page = (props: unknown) => `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: props } })}</script></html>`;
const cataloguePage = (total: number) => page({ reduxState: { vchGlbInfo: { allBrandStore: Array.from({ length: total }, (_, i) => ({ name: `Voucher ${i}`, slug: `voucher-${i}` })) } } });

describe("voucher catalogue coverage and retention", () => {
  it.each(["<html>Sign in to continue</html>", cataloguePage(5), cataloguePage(110)])("retains the last good listing on a challenge, empty or truncated catalogue", async (body) => {
    const state = emptyRefresh();
    const baseline = catalogueCrawler(state, async () => new Response(cataloguePage(200)), 0, () => start);
    const old = await baseline.refreshStore("smartbuy");
    expect(old.rows).toHaveLength(200);
    const failed = catalogueCrawler(state, async () => new Response(body), 0, () => start + day);
    const next = await failed.refreshStore("smartbuy", old);
    expect(next.rows).toEqual(old.rows);
    expect(next.checkedAt).toBe(old.checkedAt);
    expect(next.attemptedAt).toBe(new Date(start + day).toISOString());
    expect(next.error).toBeTruthy();
  });

  it("uses the cached index when conditional requests return 304, but rejects a first-run 304", async () => {
    const state = emptyRefresh();
    const unchanged = vi.fn(async (_: RequestInfo | URL, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("if-none-match")).toBe('"catalogue-v1"');
      return new Response(null, { status: 304 });
    });
    const before = await catalogueCrawler(state, async () => new Response(cataloguePage(120), { headers: { etag: '"catalogue-v1"' } }), 0, () => start).refreshStore("smartbuy");
    const after = await catalogueCrawler(state, unchanged, 0, () => start + day).refreshStore("smartbuy", before);
    expect(unchanged).toHaveBeenCalledTimes(1);
    expect(after.rows).toEqual(before.rows);
    expect(after.checkedAt).toBe(new Date(start + day).toISOString());
    const empty = await catalogueCrawler(emptyRefresh(), async () => new Response(null, { status: 304 }), 0, () => start).refreshStore("smartbuy");
    expect(empty.checkedAt).toBeUndefined();
    expect(empty.error).toMatch(/before a catalogue was saved/);
  });

  it("keeps known rows if one half of an index and offers scan fails", async () => {
    const previous = voucherListing("gyftr", "older-voucher", "Older voucher", "index");
    const state = emptyRefresh();
    const xml = `<urlset>${Array.from({ length: 120 }, (_, i) => `<url><loc>https://www.gyftr.com/new-${i}</loc></url>`).join("")}</urlset>`;
    const crawler = catalogueCrawler(state, async input => input === URLS.gyftrMap ? new Response(xml) : new Response(null, { status: 503 }), 0, () => start + day);
    const lastGood = new Date(start).toISOString();
    const result = await crawler.refreshStore("gyftr", { rows: [previous], checkedAt: lastGood });
    expect(result.rows).toHaveLength(121);
    expect(result.rows).toContainEqual(previous);
    expect(result.checkedAt).toBe(lastGood);
    expect(result.error).toContain("503");
  });

  it("honours a zero budget and backs off the whole host on a rate limit", async () => {
    const state = emptyRefresh(), catalogue = emptyCatalogue();
    const storefront = voucherListing("smartbuy", "samples", "Samples", "catalogue");
    const older = { ...storefront, details: { offer: "Previous offer", checkedAt: new Date(start - 37 * day).toISOString() } };
    catalogue.stores.smartbuy = { rows: [older, voucherListing("smartbuy", "second", "Second", "catalogue")] };
    catalogue.stores.gyftr = { rows: [voucherListing("gyftr", "samples", "Samples", "index")] };
    const fetchPage = vi.fn(async () => new Response(null, { status: 429, headers: { "Retry-After": "172800" } }));
    const crawler = catalogueCrawler(state, fetchPage, 0, () => start);
    const save = vi.fn(async () => {});
    await crawler.refreshDetails(catalogue, 0, save);
    expect(fetchPage).not.toHaveBeenCalled();
    await crawler.refreshDetails(catalogue, 2, save);
    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(state.pauseUntil["https://www.gyftr.com"]).toBe(start + 2 * day);
    expect(catalogue.stores.smartbuy.rows[0].details).toEqual(older.details);
    expect(catalogue.stores.smartbuy.error).toMatch(/rate-limited/);
  });
});

describe("voucher identity and terms", () => {
  it("finds full-width and whitespace brand variants while keeping distinct vouchers and stores", () => {
    const catalogue = emptyCatalogue();
    catalogue.stores.smartbuy = { rows: [voucherListing("smartbuy", "amazon-pay", "Amazon Pay", "catalogue"), voucherListing("smartbuy", "amazon-shopping", "Amazon Shopping", "catalogue")] };
    catalogue.stores.woohoo = { rows: [voucherListing("woohoo", "amazon-pay", "Amazon Pay", "catalogue")] };
    expect(brandSearch(" Ａｍａｚｏｎ\t")).toBe("amazon");
    expect(findVouchers(catalogue, " Ａｍａｚｏｎ\t")).toHaveLength(3);
    expect(findVouchers(catalogue, "Amazon Pay").map(row => row.store)).toEqual(["smartbuy", "woohoo"]);
    expect(findVouchers(catalogue, "Amazon Pay", "woohoo")).toHaveLength(1);
  });

  it("only indexes links on the named storefront and rejects truncated sitemaps", () => {
    expect(voucherSlug("gyftr", "https://www.gyftr.com/instantvouchers/sample")).toBeUndefined();
    expect(voucherSlug("gyftr", "https://www.gyftr.com.evil.test/sample")).toBeUndefined();
    expect(voucherSlug("gyftr", "//www.gyftr.com/sample")).toBeUndefined();
    expect(parseSitemap("woohoo", `<urlset><url><loc>https://www.woohoo.in/example-gift-card</loc></url><url><loc>https://www.woohoo.in/en-in/example-gift-card</loc></url></urlset>`).map(row => row.id)).toEqual(["example-gift-card"]);
    expect(() => parseSitemap("gyftr", "<urlset><url>")).toThrow(/incomplete/);
  });

  it("keeps missing, zero and positive inventory separate and rejects malformed face values", () => {
    const row = voucherListing("smartbuy", "sample", "Sample", "catalogue");
    const product = page({ reduxState: { vchBrandInfo: { brandDetailStore: { name: "Sample", slug: "sample", order_limit_amt: "1,00,000" }, productListStore: [
      { price: 500, available_qty: 1 }, { price: 1000, available_qty: 0 }, { price: 1500, available_qty: null }, { price: "1,2" }, { price: -1 },
    ] } } });
    expect(readVoucherDetail(row, product).details).toMatchObject({ monthlyLimit: 100000,
      amounts: [{ value: 500, stock: "available" }, { value: 1000, stock: "sold out" }, { value: 1500, stock: undefined }] });
  });

  it("takes iShop fees and monthly caps from their own paragraphs without assigning a generic cap to Amazon Pay", () => {
    const html = "<p>A 2.75% processing fee applies for select brands. The brands where this fee applies include Amazon e-Pay, Example Brand.</p>" +
      "<p>Monthly Limit (in ₹)</p><ul><li><p>Amazon: 6,000</p></li><li><p>Example Brand: 1,00,000</p></li></ul>";
    const rows = parseIshopFaq(html);
    expect(rows).toHaveLength(2);
    expect(rows[0].details).toEqual({ fee: "2.75% on credit or debit card payments" });
    expect(rows[1].details).toMatchObject({ monthlyLimit: 100000 });
  });

  it("matches Woohoo discounts to a product, preserves checkout conditions and ignores expired offers", () => {
    const sku = { sku: "SYNTHETIC", name: "Sample Lamp", url: "sample-lamp", currency: { code: "INR" },
      price: { cpg: { "": { type: "RANGE", min: "50", max: "5,000", denominations: [500, "1,2", 0] } } } };
    const campaign = (type: string, description: string, endDate: string) => ({
      title: type, description, startDate: "2026-12-18T00:00:00Z", endDate, isAllPayments: false,
      actions: [{ type, valueType: "PERCENTAGE", value: "5", maxValue: "25" }],
    });
    const html = (state: unknown) => `<script>window.__INITIAL_STATE = ${JSON.stringify(state)};</script>`;
    const product = { ...sku, campaigns: [
      campaign("DISCOUNT_WITH_COUPON", "Use code DEMO when paying by UPI.", "2026-12-21T18:29:59Z"),
      campaign("WALLET_CASHBACK", "5% cashback via a wallet.", "2026-12-21T18:29:59Z"),
      campaign("DISCOUNT_WITH_COUPON", "Yesterday’s coupon.", "2026-12-19T18:29:59Z"),
    ] };
    const [row] = parseWoohoo(html({ appReducer: { blocks: [{ products: [product] }] } }));
    expect(row.details).toMatchObject({ range: { min: 50, max: 5000 }, amounts: [{ value: 500 }] });
    const offers = activeVoucherOffers(row, start);
    expect(offers).toMatchObject([
      { kind: "upfront", label: "5% off", terms: expect.stringContaining("DEMO when paying by UPI") },
      { kind: "cashback", label: "5% cashback", terms: expect.stringContaining("via a wallet") },
    ]);
    const detail = { ...product, relativeUrl: "sample-lamp", price: { type: "RANGE", min: 50, max: 1000, currency: { code: "INR" } } };
    const productPage = (product: unknown) => html({ appReducer: { product }, productDetailsData: { productDetails: {} } });
    expect(readVoucherDetail(row, productPage(detail)).details.range).toEqual({ min: 50, max: 1000 });
    for (const variant of [{ ...detail, relativeUrl: "sample-wallet" }, { ...detail, price: { ...detail.price, currency: { code: "USD" } } }]) {
      expect(() => readVoucherDetail(row, productPage(variant))).toThrow(/requested voucher/);
    }
    expect(rewards(row).value).toBe("None");
    const [partner] = parseWoohoo(html({ appReducer: { blocks: [{ products: [product, sku] }] } }), "smartbuyWoohoo");
    expect(partner.details).toMatchObject({ range: { min: 50, max: 5000 } });
    expect(partner.url).toBe("https://instantvouchers.woohoo.in/en-in/sample-lamp");
    expect(rewards(partner)).toMatchObject({ value: "5X", how: "Infinia" });
  });

  it("keeps SmartBuy's 1X Insta Deal separate from 5X and tags eligible denominations", () => {
    const row = voucherListing("smartbuy", "sample", "Sample", "catalogue");
    const product = page({ reduxState: { vchBrandInfo: {
      brandDetailStore: { slug: "sample", name: "Sample", active_spc: "SPC" },
      productListStore: [{ price: 500, available_qty: 4 }, { price: 1000, available_qty: 3 }],
      spcsproductStore: { SPC: [{ price: 500, available_qty: 0 }, { price: 1000, available_qty: 4 }], NOSPC: [{ price: 500, available_qty: 1, default_offer_type: "DIS", default_offer_display_text: "4% off",
        default_offer_tnc: "Use UPI." }, { price: 1000, available_qty: 0, default_offer_type: "DIS", default_offer_display_text: "7% off" }] },
    } } });
    const listing = { ...row, ...readVoucherDetail(row, product) };
    expect(listing.details.offers).toEqual([{ kind: "upfront", checkout: "instadeal", label: "4% off", terms: "Use UPI.", amounts: [500] }]);
    expect(listing.details.acceleratedAmounts).toEqual([1000]);
    // 5X covers one amount and the discount the other, so each says which.
    expect(rewards(listing)).toMatchObject({ value: "5X", how: "Infinia · ₹1,000 only" });
    expect(voucherFacts(listing, Date.parse("2027-01-02")).money).toMatchObject({ value: "4% off", how: "Insta Deals · UPI · ₹500 only" });
    const onlyDeal = { ...row, ...readVoucherDetail(row, product.replace('"active_spc":"SPC"', '"active_spc":"NOSPC"')) };
    expect(rewards(onlyDeal).value).toBe("None");
  });

  it("does not borrow Amazon Shopping’s rate for Amazon Pay or assume a variant from plain Amazon", () => {
    const pay = voucherListing("ishop", "amazon-pay", "Amazon Pay", "bank terms");
    const shopping = voucherListing("ishop", "amazon-shopping", "Amazon Shopping", "bank terms");
    const ambiguous = voucherListing("ishop", "amazon", "Amazon", "bank terms");
    expect(rewards(pay, "2026-01-31").value).toBe("6X");
    expect(rewards(pay, "2026-02-01").value).toBe("None");
    expect(rewards(shopping, "2026-02-01").value).toBe("6X");
    expect(rewards(ambiguous, "2026-02-01").value).toBe("Not checked");
  });
});
