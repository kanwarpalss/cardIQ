import { gunzipSync } from "node:zlib";
import { setTimeout as wait } from "node:timers/promises";
import { pageRead, READERS, STOREFRONTS, voucherMatches, voucherSlug, type StoreCatalogue, type Storefront, type VoucherCatalogue, type VoucherDetails, type VoucherListing } from "./catalog";
import { ishopProductUrl, parseGyftrOffers, parseIshopFaq, parseIshopList, parseSitemap, parseSmartbuy, parseWoohoo, readVoucherDetail, URLS } from "./sources";

const MAX_BYTES = 3 * 1024 * 1024;
const DAY = 86_400_000;
const DETAIL_DAYS = 35;
type Page = { rows: VoucherListing[]; etag?: string; modified?: string; readAt?: number };
export type RefreshState = { pages: Record<string, Page>; pauseUntil: Record<string, number>; attempted: Record<string, number>; seeded?: boolean };
export const emptyRefresh = (): RefreshState => ({ pages: {}, pauseUntil: {}, attempted: {} });

type SourcePage = {
  url: string;
  parse: (body: string) => VoucherListing[];
  minimum: number;
  /** Days between reads, for pages that change slowly. */
  days?: number;
  /** The store's own full list. Names found only on its other pages aren't on sale. */
  full?: true;
};
const sources: Partial<Record<Storefront, SourcePage[]>> = {
  smartbuy: [{ url: URLS.smartbuy, parse: parseSmartbuy, minimum: 100 }],
  gyftr: [
    { url: URLS.gyftrMap, parse: body => parseSitemap("gyftr", body), minimum: 100 },
    { url: URLS.gyftrOffers, parse: parseGyftrOffers, minimum: 35 },
  ],
  woohoo: [
    { url: URLS.woohooMap, parse: body => parseSitemap("woohoo", body), minimum: 100 },
    { url: URLS.woohooExplore, parse: parseWoohoo, minimum: 10 },
    { url: URLS.woohoo, parse: parseWoohoo, minimum: 10 },
  ],
  smartbuyWoohoo: [
    { url: URLS.smartbuyWoohooMap, parse: body => parseSitemap("smartbuyWoohoo", body), minimum: 50 },
    { url: URLS.smartbuyWoohoo, parse: body => parseWoohoo(body, "smartbuyWoohoo"), minimum: 10 },
  ],
  ishop: [
    { url: URLS.ishopFaq, parse: parseIshopFaq, minimum: 5, days: 7 },
    { url: URLS.ishop, parse: parseIshopList, minimum: 120, full: true },
  ],
};

/** The list shows one amount's rate each day. If that moved, the other amounts' saved rates are out of date too. */
function currentRates(details: VoucherDetails): VoucherDetails {
  const { listed, amounts } = details;
  if (!listed || !amounts?.some(amount => amount.rate)) return details;
  const agrees = amounts.some(({ value, rate }) => rate && listed.rate && (listed.amount === undefined || listed.amount === value) &&
    rate.points === listed.rate.points && rate.iCash === listed.rate.iCash);
  return agrees ? details : { ...details, stale: true, amounts: amounts.map(({ value, stock }) => ({ value, stock })) };
}

const bestDiscount = (row?: VoucherListing) => Math.max(0, ...(row?.details?.offers ?? []).map(offer => Number(/([\d.]+)%/.exec(offer.label)?.[1] ?? 0)));
/** Gyftr's nightly list names only the best discount. The page's discount for each way to pay stands until that best one moves. */
function gyftrDetails(row: VoucherListing, before?: VoucherListing): VoucherDetails {
  const details = { ...before?.details, ...row.details };
  // It was on the list and no longer is, so the saved discount is over.
  if (row.evidence !== "catalogue" && before?.evidence === "catalogue") return { ...details, offers: undefined, stale: true };
  if (!before?.details?.offers?.some(offer => offer.pay)) return details;
  if (row.evidence === "catalogue" && bestDiscount(row) !== bestDiscount(before)) return { ...details, stale: true };
  return { ...details, offers: before.details.offers };
}

function retryAfter(value: string | null, now: number) {
  if (value && /^\d+$/.test(value)) return now + Number(value) * 1000;
  return value ? Date.parse(value) : 0;
}

async function readBody(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("The storefront returned an empty page.");
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) throw new Error("The storefront page exceeded the download limit.");
      parts.push(value);
    }
  } finally {
    await reader.cancel();
  }
  const bytes = Buffer.concat(parts);
  // Some sitemap servers send a gzip file without Content-Encoding.
  return (bytes[0] === 31 && bytes[1] === 139 ? gunzipSync(bytes, { maxOutputLength: MAX_BYTES }) : bytes).toString("utf8");
}

export function catalogueCrawler(state: RefreshState, fetchPage = fetch, delayMs = 5_000, now = Date.now) {
  let hits = 0;
  const lastHit = new Map<string, number>();
  async function request(url: string, validator?: Page) {
    const origin = new URL(url).origin;
    if ((state.pauseUntil[origin] ?? 0) > now()) throw new Error("The storefront is taking a break after limiting requests.");
    const delay = delayMs - (now() - (lastHit.get(origin) ?? -Infinity));
    if (delay > 0) await wait(delay);
    hits += 1;
    lastHit.set(origin, now());
    const headers = new Headers({ "User-Agent": "cardIQ-VoucherCatalogue/1.0", Accept: "text/html, application/xml;q=0.9" });
    if (validator?.etag) headers.set("If-None-Match", validator.etag);
    if (validator?.modified) headers.set("If-Modified-Since", validator.modified);
    const response = await fetchPage(url, { headers, redirect: "manual", signal: AbortSignal.timeout(25_000) });
    if (response.status === 429 || response.status === 403) {
      state.pauseUntil[origin] = Math.max(now() + DAY, retryAfter(response.headers.get("retry-after"), now()) || 0);
    }
    if (response.status !== 304 && !response.ok) {
      await response.body?.cancel();
      throw new Error(`The storefront returned HTTP ${response.status}.`);
    }
    return response;
  }

  async function discover(source: SourcePage, saved = 0): Promise<Page> {
    const previous = state.pages[source.url];
    if (source.days && previous?.readAt && now() - previous.readAt < source.days * DAY) return previous;
    const result = await request(source.url, previous);
    if (result.status === 304) {
      if (!previous?.rows.length) throw new Error("The storefront reported no change before a catalogue was saved.");
      return previous;
    }
    const rows = source.parse(await readBody(result));
    if (rows.length < Math.max(source.minimum, Math.floor(Math.max(previous?.rows.length ?? 0, saved) * 0.75))) {
      throw new Error("The storefront returned an unusually short catalogue. Using the previous list.");
    }
    return state.pages[source.url] = { rows, readAt: now(), etag: result.headers.get("etag") ?? undefined, modified: result.headers.get("last-modified") ?? undefined };
  }

  async function refreshStore(store: Storefront, old?: StoreCatalogue): Promise<StoreCatalogue> {
    const attemptedAt = new Date(now()).toISOString();
    const pages = sources[store];
    if (!pages) return { ...old, rows: old?.rows ?? [], error: "Public catalogue access hasn’t been established." };
    const rows = new Map<string, VoucherListing>();
    const errors = [];
    const onList = old?.rows.filter(row => row.evidence === "catalogue") ?? [];
    let full: Page | undefined;
    for (const page of pages) {
      let found: Page | undefined;
      try {
        found = await discover(page, page.full ? onList.length : 0);
      } catch (error) {
        errors.push(error instanceof Error ? error.message : String(error));
        // The shared catalogue, rather than this Mac's page cache, is the last good list.
        if (page.full && onList.length) found = { rows: onList };
      }
      if (page.full) full = found;
      for (const item of found?.rows ?? []) {
        const earlier = rows.get(item.id);
        rows.set(item.id, { ...item, details: { ...earlier?.details, ...item.details } });
      }
    }
    if (full) {
      const onSale = new Set(full.rows.map(row => row.id));
      for (const id of rows.keys()) if (!onSale.has(id)) rows.delete(id);
    }
    const prior = new Map(old?.rows.map(row => [row.id, row]));
    // A partially successful scan can add evidence but cannot remove listings.
    const merged = errors.length && !full ? new Map(prior) : new Map<string, VoucherListing>();
    for (const [id, found] of rows) {
      const before = prior.get(id);
      // After a failed read, missing from tonight's list proves nothing.
      const row: VoucherListing = store === "gyftr" && errors.length && found.evidence !== "catalogue" && before?.evidence === "catalogue" ? { ...found, evidence: "catalogue", details: before.details } : found;
      const checked = before?.details?.checkedAt;
      merged.set(id, { ...row, name: checked && row.evidence === "index" && before ? before.name : row.name,
        url: row.store === "ishop" ? ishopProductUrl(before?.url ?? null) ?? row.url : row.url,
        details: row.store === "gyftr" ? gyftrDetails(row, before) : currentRates({ ...before?.details, ...row.details,
          ...(row.store === "smartbuy" && before?.details?.accelerated !== undefined ? { offers: before.details.offers } : {}) }) });
    }
    return { rows: [...merged.values()], checkedAt: errors.length ? old?.checkedAt : new Date(now()).toISOString(),
      attemptedAt, error: errors.length ? [...new Set(errors)].join(" ") : undefined };
  }

  async function refreshDetails(catalogue: VoucherCatalogue, budget: number, checkpoint: () => Promise<void>, target?: Storefront, brand?: string) {
    if (!Number.isInteger(budget) || budget <= 0) return;
    for (const store of ["smartbuy", "gyftr", "woohoo", "smartbuyWoohoo", "ishop"] as const) {
      if (target && store !== target) continue;
      const entry = catalogue.stores[store];
      if (!entry?.rows.length || (state.pauseUntil[new URL(STOREFRONTS[store].url).origin] ?? 0) > now()) continue;
      const rows = entry.rows.filter(row => {
        if (store === "ishop" ? row.evidence !== "catalogue" : voucherSlug(store, row.url) !== row.id) return false;
        if (brand) return voucherMatches(row, brand);
        const due = now() - (Date.parse(row.details?.checkedAt ?? "") || 0) > DAY * DETAIL_DAYS ||
          (store === "smartbuy" && row.details?.accelerated === undefined) || row.details?.stale === true || !pageRead(row);
        return due && now() - (state.attempted[`${store}/${row.id}`] ?? 0) > DAY;
      });
      // Featured items from the bulk listing come first. Then put never-attempted URLs ahead of failed ones.
      rows.sort((a, b) => Number(b.details?.stale ?? false) - Number(a.details?.stale ?? false) ||
        Number(b.evidence === "catalogue") - Number(a.evidence === "catalogue") ||
        (state.attempted[`${store}/${a.id}`] ?? 0) - (state.attempted[`${store}/${b.id}`] ?? 0));
      let details = 0, consecutiveFailures = 0;
      for (const row of rows.slice(0, budget)) {
        state.attempted[`${store}/${row.id}`] = now();
        try {
          // iShop's product addresses can't be worked out from a name, so its reader opens the voucher from the list.
          const response = await request(store === "ishop" ? `${URLS.ishop}#${row.id}` : row.url);
          const result = readVoucherDetail(row, await readBody(response));
          if (store === "ishop") row.url = ishopProductUrl(response.headers.get("content-location")) ?? URLS.ishop;
          row.name = result.name;
          row.details = { ...row.details, ...result.details, reader: READERS[store], checkedAt: new Date(now()).toISOString() };
          details += 1;
          consecutiveFailures = 0;
        } catch (error) {
          consecutiveFailures += 1;
          console.warn(`${store} ${row.id}: ${error instanceof Error ? error.message : String(error)}`);
          if ((state.pauseUntil[new URL(row.url).origin] ?? 0) > now()) {
            entry.error = "Product details were rate-limited or blocked. Saved details are shown with their original dates.";
            break;
          }
          if (consecutiveFailures === 3) {
            entry.error = "Three product pages couldn’t be read. Kept the last good details and paused further checks for this run.";
            break;
          }
          continue;
        }
        if (details % 20 === 0) await checkpoint();
      }
      await checkpoint();
    }
  }
  return { refreshStore, refreshDetails, hits: () => hits };
}
