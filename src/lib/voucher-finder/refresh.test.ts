import { describe, expect, it, vi } from "vitest";
import { brandSearch, emptyCatalogue, findVouchers, voucherListing, voucherSlug } from "./catalog";
import { catalogueCrawler, emptyRefresh } from "./refresh";
import { parseIshopFaq, parseSitemap, readVoucherDetail, URLS } from "./sources";

const start = Date.UTC(2026, 11, 20, 10), day = 86_400_000;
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
    expect(findVouchers(catalogue, " Ａｍａｚｏｎ\t", undefined, "brand")).toHaveLength(3);
    expect(findVouchers(catalogue, "Amazon Pay", undefined, "store").map(row => row.store)).toEqual(["smartbuy", "woohoo"]);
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
});
