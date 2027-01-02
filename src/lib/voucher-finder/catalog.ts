export const STOREFRONTS = {
  ishop: { name: "iShop", url: "https://www.ishoprewards.com/" },
  smartbuy: { name: "SmartBuy Gyftr", url: "https://www.gyftr.com/instantvouchers" },
  woohoo: { name: "Woohoo", url: "https://www.woohoo.in/gift-cards" },
  gyftr: { name: "Gyftr", url: "https://www.gyftr.com/" },
  smartbuyWoohoo: { name: "SmartBuy Woohoo", url: "https://offers.smartbuy.hdfc.bank.in/" },
} as const;

export type Storefront = keyof typeof STOREFRONTS;
export const storefronts = Object.keys(STOREFRONTS) as Storefront[];
export type VoucherDetails = {
  checkedAt?: string;
  amounts?: { value: number; stock?: "available" | "sold out" }[];
  range?: { min: number; max: number };
  offer?: string;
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
  evidence: "catalogue" | "index" | "bank terms";
  source?: string;
  details?: VoucherDetails;
};

export type StoreCatalogue = {
  rows: VoucherListing[];
  checkedAt?: string;
  attemptedAt?: string;
  error?: string;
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
  const name = brandSearch(`${row.name} ${row.id}`);
  return brandSearch(input).split(" ").every(part => name.includes(part));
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
  const match = (store === "smartbuy" ? /^\/instantvouchers\/([a-z\d-]+)$/ : /^\/([a-z\d-]+)$/).exec(path);
  return match?.[1];
}

export function voucherUrl(store: Storefront, slug: string): string {
  const root = new URL(STOREFRONTS[store].url).origin;
  return `${root}/${store === "smartbuy" ? "instantvouchers/" : ""}${slug}`;
}

export function voucherListing(store: Storefront, slug: string, name: string, evidence: VoucherListing["evidence"]): VoucherListing {
  return { id: slug, store, name, evidence, url: voucherUrl(store, slug) };
}
