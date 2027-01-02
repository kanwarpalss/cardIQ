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
};
/** What iShop pays on one voucher amount: points on a card, or iCash by ICICI Net Banking. Empty means it shows neither. */
export type IshopRate = { points?: number; iCash?: number };
export type VoucherDetails = {
  checkedAt?: string;
  amounts?: { value: number; stock?: "available" | "sold out"; rate?: IshopRate }[];
  /** iShop's list shows the rate of one amount only. Other amounts can differ. */
  listed?: { amount?: number; rate?: IshopRate };
  /** The listed rate moved after the amounts were read, so their rates were dropped until the next read. */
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

export const sortChoices = { store: "Storefront", brand: "Voucher A–Z", recent: "Recently checked" } as const;
export type VoucherSort = keyof typeof sortChoices;

export function findVouchers(catalogue: VoucherCatalogue, query: string, store: Storefront | undefined, sort: VoucherSort) {
  const rows = (store ? [store] : storefronts).flatMap(key => catalogue.stores[key]?.rows ?? []);
  return rows.filter(row => voucherMatches(row, query)).sort((a, b) => {
    const byName = a.name.localeCompare(b.name, "en-IN");
    if (sort === "brand") return byName || storefronts.indexOf(a.store) - storefronts.indexOf(b.store);
    if (sort === "recent") {
      const aDate = a.details?.checkedAt ?? catalogue.stores[a.store]?.checkedAt ?? "";
      const bDate = b.details?.checkedAt ?? catalogue.stores[b.store]?.checkedAt ?? "";
      return bDate.localeCompare(aDate) || byName;
    }
    return storefronts.indexOf(a.store) - storefronts.indexOf(b.store) || byName;
  });
}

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
