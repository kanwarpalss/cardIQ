/**
 * Reads iShop's public voucher pages the way a signed-out visitor does: one ordinary
 * browser window, opened by the nightly voucher catalogue run and closed after it.
 * iShop turns away plain downloads and background browsers, so a window does appear.
 *
 * It only looks. It never signs in, adds to a cart, or touches the scrambled data feed
 * behind the page. One visit loads every voucher, so a whole night is one list load
 * plus a few products.
 *
 * `fetchPage` stands in for `fetch` in the catalogue crawler, which keeps its own pacing,
 * limits and day-long pause after a refusal. The list address returns the page; the list
 * address with `#<voucher id>` returns that voucher, one view for each amount.
 */
import { chromium, type Browser, type Locator, type Page } from "playwright";
import { ishopCards, ishopProductUrl, URLS } from "../src/lib/voucher-finder/sources";

const SKIP = new Set(["image", "media", "font"]);
const AMOUNT_PAUSE = 800;
const SETTLE = 250;

export function ishopGuest() {
  let browser: Browser | undefined, page: Page | undefined;
  /** What each voucher is called on its card, by cardIQ's id, and which card it is when two share a heading. */
  const places = new Map<string, { heading: string; nth: number }>();

  function remember(html: string) {
    const seen = new Map<string, number>();
    places.clear();
    for (const { row, heading } of ishopCards(html)) {
      const nth = seen.get(heading) ?? 0;
      seen.set(heading, nth + 1);
      places.set(row.id, { heading, nth });
    }
  }

  const cards = (from: Page) => from.locator(".each-card-column");

  /** The page draws more cards as it is scrolled. Stops when `until` appears, or when no more come. */
  async function scroll(from: Page, until?: Locator) {
    let quiet = 0;
    for (let count = await cards(from).count(); quiet < 3;) {
      if (until && await until.count()) return;
      await from.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const grew = await from.waitForFunction(before => document.querySelectorAll(".each-card-column").length > before, count, { timeout: 1_200 })
        .then(() => true, () => false);
      quiet = grew ? 0 : quiet + 1;
      count = await cards(from).count();
    }
  }

  /** Opens the list, or returns the refusal's status so the crawler can back off. */
  async function open(): Promise<number> {
    await page?.close();
    browser ??= await chromium.launch({ headless: false, args: ["--window-size=1100,800"] });
    page = await browser.newPage();
    await page.route("**/*", route => SKIP.has(route.request().resourceType()) ? route.abort() : route.continue());
    const response = await page.goto(URLS.ishop, { waitUntil: "domcontentloaded", timeout: 25_000 });
    if (!response?.ok()) return response?.status() ?? 503;
    await cards(page).first().waitFor({ timeout: 20_000 });
    const notice = page.getByRole("button", { name: /accept.*proceed/i });
    if (await notice.isVisible()) await notice.click();
    return 200;
  }

  async function list() {
    const status = await open();
    if (status !== 200 || !page) return new Response(null, { status });
    await scroll(page);
    const html = await page.content();
    remember(html);
    return new Response(html);
  }

  /** Waits until name, price and picked amount all belong to the same voucher, then copies that part of the page. */
  async function view(from: Page, heading: string, amount: string) {
    // No named helpers in here: tsx rewrites those in a way that only works outside the page.
    await from.waitForFunction(([name, value]) => {
      const [brand, price, picked] = [".brand-name", ".prodPoints", ".denom-pill.active"]
        .map(selector => document.querySelector(selector)?.textContent?.replace(/\s+/g, " ").trim() ?? "");
      return brand === name && price.replace(/\D/g, "") === value &&
        (!document.querySelector(".denom-pill") || picked.replace(/\D/g, "") === value);
    }, [heading, amount], { timeout: 8_000 });
    await from.waitForTimeout(SETTLE);
    return { url: from.url(), html: await from.locator(".container_hftab", { has: from.locator(".brand-name") }).first().evaluate(node => node.outerHTML) };
  }

  async function product(id: string) {
    if (!page) {
      const status = await open();
      if (status !== 200) return new Response(null, { status });
    }
    const shop = page!;
    if (!places.has(id)) {
      await scroll(shop);
      remember(await shop.content());
    }
    const place = places.get(id);
    if (!place) throw new Error("iShop no longer lists this voucher.");
    const { heading, nth } = place;
    try {
      const card = cards(shop).filter({ has: shop.getByRole("heading", { name: heading, exact: true }) }).nth(nth);
      await scroll(shop, card);
      await card.click({ timeout: 8_000 });
      await shop.locator(".prodPoints").first().waitFor({ timeout: 12_000 });
      // Opening the voucher clears any forward history, so from here the count only grows by our own steps.
      const opened = await shop.evaluate(() => history.length);
      const first = (await shop.locator(".prodPoints").first().innerText()).replace(/\D/g, "");
      const views = [await view(shop, heading, first)];
      const pills = (await shop.locator(".denom-pill").allInnerTexts()).map(text => text.replace(/\D/g, ""));
      for (const [index, amount] of pills.entries()) {
        if (amount === first) continue;
        await shop.waitForTimeout(AMOUNT_PAUSE);
        await shop.locator(".denom-pill").nth(index).click({ timeout: 8_000 });
        views.push(await view(shop, heading, amount));
      }
      const terms = shop.locator(".tncTab"), tab = terms.locator(".pd-tab", { hasText: /^\s*Terms/ }), more = terms.getByRole("button", { name: "View More" });
      if (await tab.count()) await tab.click();
      if (await more.count()) await more.click();
      const body = JSON.stringify({ views, terms: await terms.count() ? await terms.innerText() : "" });
      // Each amount can add a step to the browser's history. Step back over them all to the same loaded list.
      await shop.evaluate(start => history.go(start - history.length - 1), opened);
      await cards(shop).first().waitFor({ timeout: 12_000 });
      const address = ishopProductUrl(views[0].url);
      return new Response(body, { headers: address ? { "Content-Location": address } : {} });
    } catch (error) {
      // Start the next voucher from a fresh list, in case this page or its session went stale.
      await shop.close();
      page = undefined;
      throw error;
    }
  }

  return {
    fetchPage: (async (input, init) => {
      const url = new URL(String(input));
      if (url.origin !== new URL(URLS.ishop).origin) return fetch(input, init);
      return url.hash ? product(url.hash.slice(1)) : list();
    }) as typeof fetch,
    close: async () => { await browser?.close(); },
  };
}
