import { describe, expect, it, vi } from "vitest";
import { emptyCatalogue, findVouchers, voucherListing, type VoucherListing } from "./catalog";
import { ishopCash, voucherRewards } from "./comparison";
import { withIshopHistory } from "./ishop-history";
import { catalogueCrawler, emptyRefresh } from "./refresh";
import { ishopProductUrl, parseIshopList, readVoucherDetail, URLS } from "./sources";

const start = Date.UTC(2027, 0, 2, 10), day = 86_400_000, today = "2027-01-02";

// The same wording and layout as iShop's own pages, with made-up brands.
const card = (heading: string, product: string, rate: string) => `<div class="cursor col each-card-column"><div class="brand-card d-flex">
  <div class="brand-image"><img src="no-image.jpg" alt="${product}"><h5 class="fs_16">${heading}</h5></div>
  <div>${rate && `<div class="rewards-info fw_5"><p>${rate}</p></div>`}<!----></div></div></div>`;
const filler = (total: number) => Array.from({ length: total }, (_, i) => card(`Filler ${i}`, `Filler ${i} E-Voucher INR 500`, "6X Points / 1% iCash")).join("");
const list = (...cards: string[]) => `<body><h1>Shopping vouchers</h1>${cards.join("")}</body>`;
const view = (brand: string, amount: string, rate: string, pills: string[] = [amount]) => ({
  url: "https://www.ishoprewards.com/shopping-vouchers-details/SVMwMDE%3D",
  html: `<div class="mt container_hftab"><div class="left-layoutWidth"><div class="brand-card">
    <h5>${brand}</h5>${rate && `<div class="rewards-info"><p class="px-3"> ${rate} </p></div>`}</div></div>
    <span class="brand-name">${brand}</span><div class="redeem-text"><span> Online <!----></span></div>
    <div class="prodPoints"><div>${amount}</div></div>
    ${pills.map(pill => `<button class="denom-pill${pill === amount ? " active" : ""}"> ${pill} </button>`).join("")}
    <p class="similarprod">You may also like</p><div class="brand-card"><h5>Other Brand</h5><div class="rewards-info"><p>6X Points / 9.75% iCash</p></div></div></div>`,
});
const product = (views: ReturnType<typeof view>[], terms = "") => JSON.stringify({ views, terms });
const faq = "<p>A 2.5% processing fee applies for select brands. The brands where this fee applies include Amazon e-Pay, Sample Shop.</p>" +
  "<p>Monthly Limit (in ₹)</p><p>Sample Shop: 12,000</p><p>Brand A: 1,000</p><p>Brand B: 1,000</p><p>Brand C: 1,000</p>";
const one = (html: string): VoucherListing => parseIshopList(list(html))[0];

describe("iShop's voucher list", () => {
  it("keeps points, iCash and no-rate vouchers apart", () => {
    const rows = parseIshopList(list(
      card("Sample Shop", "Sample Shop E-Voucher INR 500", "6X Points / 0.25% iCash"),
      card("Sample Gold", "Sample Gold E-Voucher INR 1,000", "1% iCash"),
      card("Sample Tech", "Sample Tech E-Vouicher INR 1,00,000", "6X Points"),
      card("Sample Food", "Sample Food eGift Card - 500", ""),
    ));
    expect(rows.map(row => row.details?.listed)).toEqual([
      { amount: 500, rate: { points: 6, iCash: 0.25 } }, { amount: 1000, rate: { iCash: 1 } }, { amount: 100000, rate: { points: 6 } }, { amount: 500, rate: {} },
    ]);
    expect(rows.every(row => row.evidence === "catalogue" && !row.alias)).toBe(true);
    expect(voucherRewards(rows[1], today)[0]).toMatch(/^No iShop points bonus/);
    expect(voucherRewards(rows[3], today).join()).not.toMatch(/6X/);
    expect(ishopCash(rows[3])).toEqual([]);
  });

  it("trusts the rate iShop shows today over the dated no-bonus list", () => {
    expect(voucherRewards(one(card("Zomato", "Zomato E-Voucher INR 500", "6X Points")), today)[0]).toMatch(/^6X/);
    expect(voucherRewards(one(card("Zomato", "Zomato E-Voucher INR 500", "")), today)[0]).toMatch(/^No iShop points bonus/);
    // With no rate to read, the dated list still stops a 6X guess.
    expect(voucherRewards(voucherListing("ishop", "zomato", "Zomato", "bank terms"), today)[0]).toMatch(/^1X.*no iShop bonus/);
    expect(voucherRewards(voucherListing("ishop", "zomato", "Zomato", "bank terms"), "2027-01-01")[0]).toMatch(/^6X/);
  });

  it("surfaces an offer it can't read and refuses to guess its rate", () => {
    const row = one(card("Sample Shop", "Sample Shop E-Voucher INR 500", "Flat 10% off"));
    expect(row.details).toMatchObject({ offer: "Advertised: Flat 10% off", listed: { rate: undefined } });
    for (const label of ["Flat 10% off", "3X Reward Points"]) {
      expect(voucherRewards(one(card("Sample Shop", "Sample Shop E-Voucher INR 500", label)), today).join()).not.toMatch(/\dX/);
    }
  });

  it("reads the amount however the rupee sign is written", () => {
    for (const product of ["Sample Shop E-Voucher Rs. 500", "Sample Shop E-Voucher ₹500", "Sample Shop E-Voucher INR 500"]) {
      expect(one(card("Sample Shop", product, "6X Points"))).toMatchObject({ id: "sample-shop", details: { listed: { amount: 500 } } });
    }
  });

  it("uses the fuller product name and finds the voucher by either one", () => {
    const rows = parseIshopList(list(card("Swiggy", "Swiggy Money E-Voucher INR 1000", "3% iCash"), card("Indian Terrrain", "Indian Terrain E-Voucher INR 500", "6X Points")));
    expect(rows[0]).toMatchObject({ id: "swiggy-money", name: "Swiggy Money", alias: "Swiggy" });
    const catalogue = { ...emptyCatalogue(), stores: { ishop: { rows } } };
    expect(findVouchers(catalogue, "indian terrain", undefined, "brand")).toHaveLength(1);
    expect(() => parseIshopList(list(card("Twin", "Twin E-Voucher INR 500", ""), card("Twin", "Twin E-Voucher INR 900", "")))).toThrow(/can't tell apart/);
  });
});

describe("iShop's rate for each amount", () => {
  const row = one(card("Sample Shop", "Sample Shop E-Voucher INR 500", "6X Points / 0.25% iCash"));
  const pills = ["₹500", "₹1000", "₹1,500"];

  it("gives every amount its own rate and ignores the similar-voucher strip", () => {
    const { details } = readVoucherDetail(row, product([
      view("Sample Shop", "₹500", "6X Points / 0.25% iCash", pills), view("Sample Shop", "₹1000", "", pills), view("Sample Shop", "₹1,500", "6X Points / 5% iCash", pills),
    ], "Important Instructions:\nThe validity period on the E-Vouchers is for 365 days.\nOnly one E-Voucher can be redeemed on a single order."));
    expect(details.amounts).toEqual([{ value: 500, rate: { points: 6, iCash: 0.25 } }, { value: 1000, rate: {} }, { value: 1500, rate: { points: 6, iCash: 5 } }]);
    expect(details).toMatchObject({ validity: "365 days", redemption: "Online", restrictions: "Only one E-Voucher can be redeemed on a single order." });
    const checked = { ...row, details: { ...row.details, ...details } };
    expect(voucherRewards(checked, today)).toEqual([
      expect.stringMatching(/^6X Emeralde Private on ₹500, ₹1,500 ·/), expect.stringMatching(/^No iShop points bonus on ₹1,000 ·/)]);
    expect(ishopCash(checked)).toEqual(["5% iCash on ₹1,500", "0.25% iCash on ₹500"]);
  });

  it.each(["Online <!----> In-Store", "In-Store <!----> Online"])("says a voucher works both ways whichever iShop lists first: %s", (label) => {
    const both = view("Sample Shop", "₹500", "6X Points");
    both.html = both.html.replace("<span> Online <!----></span>", `<span> ${label} </span>`);
    expect(readVoucherDetail(row, product([both])).details.redemption).toBe("Online and in store");
  });

  it("rejects a page whose price and picked amount disagree, or with no voucher on it", () => {
    const stale = view("Sample Shop", "₹500", "6X Points", pills);
    stale.html = stale.html.replace('denom-pill"> ₹1000', 'denom-pill active"> ₹1000').replace('denom-pill active"> ₹500', 'denom-pill"> ₹500');
    expect(() => readVoucherDetail(row, product([stale]))).toThrow(/doesn't match/);
    expect(() => readVoucherDetail(row, product([]))).toThrow(/any voucher amounts/);
    expect(() => readVoucherDetail(row, product([view("Other Brand", "₹500", "9.75% iCash")]))).toThrow(/different voucher/);
  });

  it("shows an amount's unreadable offer instead of dropping it", () => {
    const { details } = readVoucherDetail(row, product([view("Sample Shop", "₹500", "3X Reward Points", pills), view("Sample Shop", "₹1000", "6X Points", pills)]));
    expect(details.offers).toEqual([{ kind: "promotion", label: "3X Reward Points", amounts: [500] }]);
    expect(details.amounts?.[0]).toEqual({ value: 500 });
  });

  it("only links to iShop's own product pages", () => {
    expect(ishopProductUrl("https://www.ishoprewards.com/shopping-vouchers-details/SVMwMDE%3D?x=1")).toBe("https://www.ishoprewards.com/shopping-vouchers-details/SVMwMDE%3D");
    for (const bad of [null, "", "javascript:alert(1)", "https://www.ishoprewards.com/cart", "https://www.ishoprewards.com.evil.test/shopping-vouchers-details/SVMw"]) expect(ishopProductUrl(bad)).toBeUndefined();
  });
});

describe("keeping the iShop catalogue current", () => {
  const shop = (rate = "6X Points / 0.25% iCash") => card("Sample Shop", "Sample Shop E-Voucher INR 500", rate);
  const pages = (listing: () => Response, detail = () => product([view("Sample Shop", "₹500", "6X Points / 0.25% iCash", ["₹500", "₹1000"]), view("Sample Shop", "₹1000", "6X Points", ["₹500", "₹1000"])])) =>
    vi.fn(async (input: RequestInfo | URL) => input === URLS.ishopFaq ? new Response(faq) : input === URLS.ishop ? listing()
      : new Response(detail(), { headers: { "Content-Location": "https://www.ishoprewards.com/shopping-vouchers-details/SVMwMDE%3D" } }));
  const find = (rows: VoucherListing[]) => rows.find(row => row.id === "sample-shop")!;

  it("adds the bank's fee and limit to listed vouchers, drops names iShop doesn't sell, and reads the FAQ weekly", async () => {
    const state = emptyRefresh(), fetchPage = pages(() => new Response(list(shop(), filler(130))));
    const old = { rows: [{ id: "old-promo", name: "Old promo", store: "ishop", evidence: "bank terms", url: URLS.ishop } satisfies VoucherListing] };
    const first = await catalogueCrawler(state, fetchPage, 0, () => start).refreshStore("ishop", old);
    expect(first.rows).toHaveLength(131);
    expect(find(first.rows).details).toMatchObject({ fee: expect.stringContaining("2.5%"), monthlyLimit: 12000 });
    const saved = JSON.parse(JSON.stringify(state));
    await catalogueCrawler(saved, fetchPage, 0, () => start + day).refreshStore("ishop", first);
    expect(fetchPage.mock.calls.map(call => call[0])).toEqual([URLS.ishopFaq, URLS.ishop, URLS.ishop]);
  });

  it.each([["blocked", () => new Response(null, { status: 403 })], ["cut short", () => new Response(list(filler(90)))], ["empty", () => new Response("<html></html>")]])(
    "keeps every saved voucher and its date when the list is %s", async (_, broken) => {
      const state = emptyRefresh();
      const first = await catalogueCrawler(state, pages(() => new Response(list(shop(), filler(130)))), 0, () => start).refreshStore("ishop");
      const next = await catalogueCrawler(state, pages(broken), 0, () => start + day).refreshStore("ishop", first);
      expect(next.rows.map(row => row.id).sort()).toEqual(first.rows.map(row => row.id).sort());
      expect(next.checkedAt).toBe(first.checkedAt);
      expect(next.error).toBeTruthy();
      // This Mac's own cache can be missing or older than the shared catalogue. The saved rows still win.
      const newer = { ...first, rows: [...first.rows, { ...find(first.rows), id: "brand-new" }] };
      for (const cache of [state, emptyRefresh()]) {
        const kept = await catalogueCrawler({ ...cache, pauseUntil: {} }, pages(broken), 0, () => start + 3 * day).refreshStore("ishop", newer);
        expect(kept.rows.map(row => row.id).sort()).toEqual(newer.rows.map(row => row.id).sort());
        expect(find(kept.rows).evidence).toBe("catalogue");
      }
    });

  it("measures a short list against the saved catalogue, not only this Mac's cache", async () => {
    const saved = { rows: parseIshopList(list(filler(250))) };
    const next = await catalogueCrawler(emptyRefresh(), pages(() => new Response(list(filler(130)))), 0, () => start).refreshStore("ishop", saved);
    expect(next.rows).toHaveLength(250);
    expect(next.error).toMatch(/short/);
  });

  it.each([["moves to another amount", "Sample Shop E-Voucher INR 250", "1% iCash"], ["loses its amount", "Sample Shop", "1% iCash"], ["can't be read", "Sample Shop E-Voucher INR 500", "2X Reward Points"]])(
    "drops old per-amount rates when the listed rate %s", async (_, product, rate) => {
      const state = emptyRefresh(), catalogue = emptyCatalogue();
      const before = catalogueCrawler(state, pages(() => new Response(list(shop(), filler(130)))), 0, () => start);
      catalogue.stores.ishop = await before.refreshStore("ishop");
      await before.refreshDetails(catalogue, 1, async () => {}, "ishop", "sample shop");
      const next = await catalogueCrawler(state, pages(() => new Response(list(card("Sample Shop", product, rate), filler(130)))), 0, () => start + 2 * day)
        .refreshStore("ishop", catalogue.stores.ishop);
      expect(voucherRewards(find(next.rows), today).join()).not.toMatch(/6X/);
    });

  it("doesn't reopen a voucher every night because one label can't be read or the list names no amount", async () => {
    const state = emptyRefresh(), catalogue = emptyCatalogue();
    const plain = () => new Response(list(card("Sample Shop", "Sample Shop", "6X Points / 0.25% iCash"), filler(130)));
    const odd = () => product([view("Sample Shop", "₹500", "6X Points / 0.25% iCash", ["₹500", "₹1000"]), view("Sample Shop", "₹1000", "3X Reward Points", ["₹500", "₹1000"])]);
    const first = catalogueCrawler(state, pages(plain, odd), 0, () => start);
    catalogue.stores.ishop = await first.refreshStore("ishop");
    await first.refreshDetails(catalogue, 1, async () => {}, "ishop", "sample shop");
    const fetchPage = pages(plain, odd), later = catalogueCrawler(state, fetchPage, 0, () => start + 2 * day);
    catalogue.stores.ishop = await later.refreshStore("ishop", catalogue.stores.ishop);
    await later.refreshDetails(catalogue, 1, async () => {}, "ishop");
    expect(fetchPage.mock.calls.at(-1)?.[0]).toBe(`${URLS.ishop}#filler-0`);
  });

  it("drops old per-amount rates when the listed rate moves, then reads that voucher first", async () => {
    const state = emptyRefresh(), catalogue = emptyCatalogue();
    const save = async () => {};
    const before = catalogueCrawler(state, pages(() => new Response(list(shop(), filler(130)))), 0, () => start);
    catalogue.stores.ishop = await before.refreshStore("ishop");
    await before.refreshDetails(catalogue, 1, save, "ishop", "sample shop");
    expect(find(catalogue.stores.ishop.rows)).toMatchObject({ url: expect.stringContaining("/shopping-vouchers-details/"), details: { amounts: [{ value: 500 }, { value: 1000, rate: { points: 6 } }] } });
    const fetchPage = pages(() => new Response(list(shop("1% iCash"), filler(130))), () => product([view("Sample Shop", "₹500", "1% iCash")]));
    const later = catalogueCrawler(state, fetchPage, 0, () => start + 2 * day);
    catalogue.stores.ishop = await later.refreshStore("ishop", catalogue.stores.ishop);
    const moved = find(catalogue.stores.ishop.rows);
    expect(moved.details).toMatchObject({ stale: true, amounts: [{ value: 500 }, { value: 1000 }] });
    expect(moved.details?.amounts?.some(amount => amount.rate)).toBe(false);
    expect(voucherRewards(moved, today).join()).not.toMatch(/6X/);
    await later.refreshDetails(catalogue, 1, save, "ishop");
    expect(fetchPage.mock.calls.at(-1)?.[0]).toBe(`${URLS.ishop}#sample-shop`);
    expect(find(catalogue.stores.ishop.rows).details?.amounts).toEqual([{ value: 500, rate: { iCash: 1 } }]);
    expect(find(catalogue.stores.ishop.rows).details?.stale).toBeUndefined();
  });

  it("marks a voucher bought before as unlisted only when iShop's full list is known", () => {
    const bought: VoucherListing = { id: "gone", name: "Gone", store: "ishop", evidence: "purchase history", url: URLS.ishop, previouslyBoughtAt: "2026-12-01T10:00:00.000Z" };
    expect(withIshopHistory({ rows: [one(shop())] }, [bought]).rows.at(-1)).toMatchObject({ id: "gone", unlisted: true });
    expect(withIshopHistory({ rows: [] }, [bought]).rows[0].unlisted).toBeUndefined();
  });
});
