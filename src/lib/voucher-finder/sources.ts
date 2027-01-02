import { DomUtils, parseDocument } from "htmlparser2";
import { STOREFRONTS, voucherListing, voucherSlug, type Storefront, type VoucherDetails, type VoucherListing } from "./catalog";

export const URLS = {
  smartbuy: STOREFRONTS.smartbuy.url,
  gyftrMap: "https://www.gyftr.com/sitemap.xml",
  gyftrOffers: "https://www.gyftr.com/discount",
  woohooMap: "https://www.woohoo.in/sitemap.xml",
  woohoo: STOREFRONTS.woohoo.url,
  ishop: "https://www.icici.bank.in/ishop",
  ishopFaq: "https://www.icici.bank.in/ishop/faqs",
};

type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue => value && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : {};
const records = (value: unknown) => Array.isArray(value) ? value.map(record) : [];
const short = (value: unknown) => typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 220) : "";
const plain = (html: string) => short(DomUtils.textContent(parseDocument(html)));
const slugPattern = /^[a-z\d]+(?:-[a-z\d]+)*$/;

function number(value: unknown, zero = false): number | undefined {
  if (typeof value !== "number" && (typeof value !== "string" || !/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d+)?$/.test(value.trim()))) return;
  const n = typeof value === "number" ? value : Number(value.replaceAll(",", ""));
  if (Number.isFinite(n) && n <= Number.MAX_SAFE_INTEGER && (zero ? n >= 0 : n > 0)) return n;
}

function nextProps(html: string) {
  const script = /<script\b[^>]*\bid="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1];
  if (!script) throw new Error("The storefront did not return its public catalogue data.");
  return record(record(record(JSON.parse(script)).props).pageProps);
}

function woohooState(html: string) {
  const script = /window\.__INITIAL_STATE\s*=\s*({[\s\S]*?})\s*;?\s*<\/script>/.exec(html)?.[1];
  if (!script) throw new Error("Woohoo did not return its public voucher data.");
  return record(JSON.parse(script));
}

const title = (id: string) => id.replace(/-/g, " ").replace(/\b\w/g, c => c.toUpperCase());

export function parseSmartbuy(html: string): VoucherListing[] {
  const publicData = record(nextProps(html).reduxState);
  return records(record(publicData.vchGlbInfo).allBrandStore).flatMap(row => {
    const name = short(row.name), slug = short(row.slug);
    return name && slugPattern.test(slug) ? [voucherListing("smartbuy", slug, name, "catalogue")] : [];
  });
}

const gyftrPages = new Set(["cart", "discount", "offers", "faqs", "about-us", "privacy-policy", "terms-and-conditions", "my-profile", "order-history", "wallet-transaction", "corporategifting"]);

export function parseSitemap(store: "gyftr" | "woohoo", xml: string): VoucherListing[] {
  if (!/<urlset[\s>]/.test(xml) || !/<\/urlset>\s*$/.test(xml)) throw new Error("The voucher index was incomplete.");
  const products = new Map<string, VoucherListing>();
  for (const [, href] of xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)) {
    const slug = voucherSlug(store, href);
    if (!slug || !slugPattern.test(slug)) continue;
    if (store === "gyftr" ? gyftrPages.has(slug) : !/gift|voucher/.test(slug)) continue;
    products.set(slug, voucherListing(store, slug, title(slug), "index"));
  }
  return [...products.values()];
}

export function parseGyftrOffers(html: string): VoucherListing[] {
  return records(nextProps(html).disBrandData).flatMap(row => {
    const slug = short(row.slug), name = short(row.brand_name);
    if (!slugPattern.test(slug) || !name) return [];
    const discount = number(row.totalDis), coupon = short(row.coupon_code);
    const offer = discount && discount <= 100 ? `Advertised up to ${discount}% off${coupon ? ` · Code ${coupon}` : ""}` : undefined;
    return [{ ...voucherListing("gyftr", slug, name, "catalogue"), details: { offer } }];
  });
}

function woohooTerms(row: RecordValue): VoucherDetails {
  const price = record(record(record(row.price).cpg)[""]);
  const min = number(price.min), max = number(price.max);
  const amounts = Array.isArray(price.denominations) ? price.denominations.flatMap(value => {
    const amount = number(value);
    return amount === undefined ? [] : [{ value: amount }];
  }) : [];
  const campaign = records(row.campaigns).find(c => short(c.description));
  return {
    range: price.type === "RANGE" && min !== undefined && max !== undefined && max >= min ? { min, max } : undefined,
    amounts: amounts.length ? amounts : undefined,
    offer: campaign ? plain(short(campaign.description)) : short(row.offerShortDesc) ? `Advertised: ${plain(short(row.offerShortDesc))}` : undefined,
  };
}

export function parseWoohoo(html: string): VoucherListing[] {
  const rows = new Map<string, VoucherListing>();
  function collect(value: unknown, depth: number) {
    if (depth > 12 || !value || typeof value !== "object") return;
    const row = record(value), name = short(row.name), slug = short(row.url);
    if (name && slugPattern.test(slug) && short(row.sku) && record(row.currency).code === "INR") {
      rows.set(slug, { ...voucherListing("woohoo", slug, name, "catalogue"), details: woohooTerms(row) });
      return;
    }
    for (const child of Object.values(value)) collect(child, depth + 1);
  }
  collect(record(woohooState(html).appReducer), 0);
  return [...rows.values()];
}

const iciciProduct = (id: string, name: string, source: string, details: VoucherDetails): VoucherListing => ({
  id, name, store: "ishop", evidence: "bank terms", url: STOREFRONTS.ishop.url, source, details,
});

function iciciName(name: string): [string, string] {
  const normalized = name.toLowerCase().replace(/[^a-z\d]+/g, "-").replace(/^-|-$/g, "");
  if (normalized === "amazon-e-pay") return ["amazon-pay", "Amazon Pay"];
  if (normalized === "swiggy-money-e-voucher") return ["swiggy-money", "Swiggy Money"];
  if (normalized === "big-basket") return ["bigbasket", "BigBasket"];
  return [normalized, name];
}

export function parseIshopFaq(html: string): VoucherListing[] {
  const doc = parseDocument(html);
  const body = DomUtils.getElementsByTagName("p", doc.children).map(node => DomUtils.textContent(node).replace(/\s+/g, " ").trim());
  const found = body.find(line => line.includes("processing fee") && line.includes("brands where this fee applies"));
  const fee = found?.match(/^A ([\d.]+)% processing fee/);
  const example = found?.match(/brands where this fee applies include ([^.]+)\./i);
  if (!fee || !example) throw new Error("ICICI did not publish the expected voucher fee and limit section.");
  const rows = new Map<string, VoucherListing>();
  for (const value of example[1].split(/,\s*|\s+and\s+/)) {
    const [id, name] = iciciName(value);
    rows.set(id, iciciProduct(id, name, URLS.ishopFaq, { fee: `${fee[1]}% on credit or debit card payments` }));
  }
  const heading = body.indexOf("Monthly Limit (in ₹)");
  for (const line of heading < 0 ? [] : body.slice(heading + 1, heading + 21)) {
    const limit = /^([\w ]+):\s*([\d,]+)$/.exec(line);
    if (!limit) break;
    const [id, name] = iciciName(limit[1]);
    // ICICI's generic Amazon limit does not identify which variant it applies to.
    if (id === "amazon") continue;
    const previous = rows.get(id);
    rows.set(id, iciciProduct(id, name, URLS.ishopFaq, { ...previous?.details, monthlyLimit: number(limit[2]) }));
  }
  return [...rows.values()];
}

export function parseIshopOffers(html: string): VoucherListing[] {
  const doc = parseDocument(html);
  return DomUtils.getElementsByTagName("a", doc.children).flatMap(link => {
    if (link.attribs.href?.replace(/\/$/, "") !== "https://www.ishoprewards.com") return [];
    const image = DomUtils.getElementsByTagName("img", link.children)[0];
    const alt = short(image?.attribs.alt);
    const match = /^(.*?) Get (\d+X Reward Points)(?: \/ ([\d.]+% iCash))?/i.exec(alt);
    if (!match) return [];
    const [id, name] = iciciName(match[1]);
    const rewards = `${match[2]} on eligible cards${match[3] ? ` or ${match[3]} via net banking` : ""}`;
    return [iciciProduct(id, name[0].toUpperCase() + name.slice(1), URLS.ishop, { rewards })];
  });
}

const redemption = (value: unknown) => ({ ON: "Online", OFF: "In store", B: "Online and in store" }[short(value)] ?? (short(value) || undefined));
const amountStock = (value: unknown): "available" | "sold out" | undefined => {
  const quantity = number(value, true);
  if (quantity !== undefined) return quantity === 0 ? "sold out" : "available";
};

export function readVoucherDetail(row: VoucherListing, html: string): { name: string; details: VoucherDetails } {
  if (row.store === "woohoo") {
    const product = record(record(woohooState(html).productDetailsData).productDetails);
    const name = short(product.name);
    if (!name || short(product.url) !== row.id) throw new Error("Woohoo did not return the requested voucher.");
    return { name, details: { ...woohooTerms(product), validity: short(product.validity) || undefined,
      redemption: short(product.redemptionType) || undefined } };
  }
  const data = record(nextProps(html).reduxState);
  if (row.store === "smartbuy") {
    const info = record(data.vchBrandInfo), brand = record(info.brandDetailStore), name = short(brand.name);
    const products = records(info.productListStore);
    if (!name || short(brand.slug) !== row.id || !products.length) throw new Error("SmartBuy did not return the requested voucher.");
    const amounts = products.flatMap(product => {
      const value = number(product.price);
      return value !== undefined ? [{ value, stock: amountStock(product.available_qty) }] : [];
    });
    const flexible = products.find(product => number(product.d_min_price) && number(product.d_max_price));
    const min = number(flexible?.d_min_price), max = number(flexible?.d_max_price);
    const offers = records(record(info.spcsproductStore).NOSPC).filter(product => amountStock(product.available_qty) !== "sold out");
    const offer = offers.map(product => short(product.default_offer_display_text)).find(Boolean);
    return { name, details: { amounts, range: min && max && max >= min ? { min, max } : undefined,
      offer: offer ? `Insta Deals: ${plain(offer)}. Eligible amounts and payment methods can vary.` : undefined,
      rewards: "Eligible cards can earn accelerated rewards. Check the offer chosen at checkout.",
      validity: plain(short(brand.voucher_validity)) || undefined, redemption: redemption(brand.redemption_type),
      monthlyLimit: number(brand.order_limit_amt) } };
  }
  const info = record(data.brandInfo), brand = record(info.brandDetailStore), name = short(brand.brand_name);
  const products = records(info.productDetailStore);
  if (!name || short(brand.slug) !== row.id || !products.length) throw new Error("Gyftr did not return the requested voucher.");
  const flexible = products.find(product => product.isEditPrice === true && number(product.max_value));
  const min = number(flexible?.mrp), max = number(flexible?.max_value);
  const amounts = products.flatMap(product => {
    const value = number(product.mrp);
    return value !== undefined && product.isEditPrice !== true ? [{ value, stock: amountStock(product.stock_left) }] : [];
  });
  return { name, details: { amounts, range: min && max && max >= min ? { min, max } : undefined,
    redemption: redemption(brand.redemption_type), restrictions: plain(short(brand.important_instruction)) || undefined } };
}
