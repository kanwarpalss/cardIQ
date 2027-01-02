export const STOREFRONTS = {
  ishop: { name: "iShop", url: "https://www.ishoprewards.com/" },
  smartbuy: { name: "SmartBuy Gyftr", url: "https://www.gyftr.com/instantvouchers" },
  woohoo: { name: "Woohoo", url: "https://www.woohoo.in/gift-cards" },
  gyftr: { name: "Gyftr", url: "https://www.gyftr.com/" },
  smartbuyWoohoo: { name: "SmartBuy Woohoo", url: "https://instantvouchers.woohoo.in/en-in/categories/all-brands" },
} as const;

export type Storefront = keyof typeof STOREFRONTS;
export const storefronts = Object.keys(STOREFRONTS) as Storefront[];
export type VoucherOffer = {
  kind: "upfront" | "cashback" | "promotion";
  label: string;
  terms?: string;
  startsAt?: string;
  endsAt?: string;
  amounts?: number[];
  checkout?: "instadeal" | "accelerated";
  /** The ways to pay that get this offer, in the shop's own words. */
  pay?: string[];
};
/** What iShop pays on one voucher amount: points on a card, or iCash by ICICI Net Banking. Empty means it shows neither. */
export type IshopRate = { points?: number; iCash?: number };
export type VoucherDetails = {
  checkedAt?: string;
  /** Which version of the shop's page reader read this. See READERS. */
  reader?: number;
  amounts?: { value: number; stock?: "available" | "sold out"; rate?: IshopRate }[];
  /** iShop's list shows the rate of one amount only. Other amounts can differ. */
  listed?: { amount?: number; rate?: IshopRate };
  /** The shop's list moved after this page was read, so what the list contradicts was dropped until the next read. */
  stale?: true;
  range?: { min: number; max: number };
  offer?: string;
  offers?: VoucherOffer[];
  accelerated?: boolean;
  acceleratedAmounts?: number[];
  fee?: string;
  rewards?: string;
  validity?: string;
  redemption?: string;
  monthlyLimit?: number;
  restrictions?: string;
  /** Posted as a plastic card, not sent by email. */
  plastic?: true;
};
export type VoucherListing = {
  id: string;
  store: Storefront;
  name: string;
  url: string;
  evidence: "catalogue" | "index" | "bank terms" | "purchase history";
  source?: string;
  previouslyBoughtAt?: string;
  /** Another name the storefront uses for the same voucher, so a search finds either. */
  alias?: string;
  /** Bought before, but missing from the storefront's full list. */
  unlisted?: true;
  details?: VoucherDetails;
};

/** Raise a shop's number when its page reader learns something new. Pages read by an older one are then read again, a few a night. */
export const READERS: Partial<Record<Storefront, number>> = { gyftr: 3, woohoo: 3, smartbuyWoohoo: 3 };
/** Whether the current reader has been through this voucher's own page, so a missing fact means the shop doesn't state it. */
export const pageRead = (row: VoucherListing) => Boolean(row.details?.checkedAt) && row.details?.reader === READERS[row.store];

export type StoreCatalogue = {
  rows: VoucherListing[];
  checkedAt?: string;
  attemptedAt?: string;
  error?: string;
  historyUnavailable?: true;
};
export type VoucherCatalogue = { version: 1; stores: Partial<Record<Storefront, StoreCatalogue>> };
export const emptyCatalogue = (): VoucherCatalogue => ({ version: 1, stores: {} });

export function storefrontOf(value: string | null): Storefront | undefined {
  return storefronts.find(store => store === value);
}

export function brandSearch(value: string): string {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function voucherMatches(row: VoucherListing, input: string): boolean {
  const name = brandSearch(`${row.name} ${row.alias ?? ""} ${row.id}`);
  return brandSearch(input).split(" ").every(part => name.includes(part) || name.replaceAll(" ", "").includes(part));
}

export function findVouchers(catalogue: VoucherCatalogue, query: string, store?: Storefront) {
  return (store ? [store] : storefronts).flatMap(key => catalogue.stores[key]?.rows ?? []).filter(row => voucherMatches(row, query));
}

/** Terms without what they rule out, so "not valid on EMI" never reads as "EMI only". */
export const allowed = (terms = "") => terms.replace(/\bnon-?\s?EMI\b/gi, "").replace(/\b(?:not|cannot|can't|except|exclud(?:es?|ing))\b.*?(?=[.;](?:\s|$)|\n|$)/gi, "");

export function voucherSlug(store: Storefront, href: string): string | undefined {
  const url = URL.parse(href);
  if (!url || url.origin !== new URL(STOREFRONTS[store].url).origin || url.username || url.password) return;
  const path = url.pathname.replace(/\/$/, "");
  const pattern = store === "smartbuy" ? /^\/instantvouchers\/([a-z\d-]+)$/
    : store === "smartbuyWoohoo" ? /^\/en-in\/([a-z\d-]+)$/ : /^\/([a-z\d-]+)$/;
  const match = pattern.exec(path);
  return match?.[1];
}

export function voucherUrl(store: Storefront, slug: string): string {
  const root = new URL(STOREFRONTS[store].url).origin;
  return `${root}/${store === "smartbuy" ? "instantvouchers/" : store === "smartbuyWoohoo" ? "en-in/" : ""}${slug}`;
}

export function voucherListing(store: Storefront, slug: string, name: string, evidence: VoucherListing["evidence"]): VoucherListing {
  return { id: slug, store, name, evidence, url: voucherUrl(store, slug) };
}
