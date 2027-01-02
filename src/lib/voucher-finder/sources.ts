import { DomUtils, parseDocument } from "htmlparser2";
import { brandSearch, STOREFRONTS, voucherListing, voucherSlug, type IshopRate, type VoucherDetails, type VoucherListing, type VoucherOffer } from "./catalog";

export const URLS = {
  smartbuy: STOREFRONTS.smartbuy.url,
  gyftrMap: "https://www.gyftr.com/sitemap.xml",
  gyftrOffers: "https://www.gyftr.com/discount",
  woohooMap: "https://www.woohoo.in/sitemap.xml",
  woohoo: "https://www.woohoo.in/gift-cards/",
  woohooExplore: "https://www.woohoo.in/explore",
  smartbuyWoohooMap: "https://instantvouchers.woohoo.in/en-in/sitemap.xml",
  smartbuyWoohoo: STOREFRONTS.smartbuyWoohoo.url,
  ishop: "https://www.ishoprewards.com/shopping-vouchers-list",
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
  const props = nextProps(html);
  const publicData = record(props.reduxState);
  const offers = new Map<string, VoucherOffer>();
  for (const row of records(record(props.homesData).deals_data)) {
    const slug = short(row.brand_slug), label = plain(short(row.display_text));
    if (slug && label) offers.set(slug, { kind: row.discount === "DIS" && /%\s*off\b/i.test(label) ? "upfront" : "promotion",
      label, checkout: "instadeal", terms: "Check voucher amounts and payment eligibility at checkout." });
  }
  return records(record(publicData.vchGlbInfo).allBrandStore).flatMap(row => {
    const name = short(row.name), slug = short(row.slug);
    if (!name || !slugPattern.test(slug)) return [];
    const productName = slug === "amazon-gift-vouchers" && name.toLowerCase() === "amazon" ? "Amazon Pay" : name;
    const deal = offers.get(slug);
    return [{ ...voucherListing("smartbuy", slug, productName, "catalogue"), ...(deal ? { details: { offers: [deal] } } : {}) }];
  });
}

const gyftrPages = new Set(["cart", "discount", "offers", "faqs", "about-us", "privacy-policy", "terms-and-conditions", "my-profile", "order-history", "wallet-transaction", "corporategifting"]);

export function parseSitemap(store: "gyftr" | "woohoo" | "smartbuyWoohoo", xml: string): VoucherListing[] {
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
    const label = discount && discount <= 100 ? `Advertised up to ${discount}%${coupon ? ` · Code ${coupon}` : ""}` : "";
    const kind = row.offer_type === "DISCOUNT" ? "upfront" : row.offer_type === "CASHBACK" ? "cashback" : "promotion";
    const offers: VoucherOffer[] = label ? [{ kind, label, terms: "Rate and eligible payment methods may vary at checkout." }] : [];
    return [{ ...voucherListing("gyftr", slug, name, "catalogue"), details: { offers, offer: undefined } }];
  });
}

function woohooOffers(row: RecordValue): VoucherOffer[] {
  return records(row.campaigns).flatMap(campaign => {
    const startsAt = short(campaign.startDate), endsAt = short(campaign.endDate);
    if (!Number.isFinite(Date.parse(startsAt)) || !Number.isFinite(Date.parse(endsAt))) return [];
    const text = typeof campaign.description === "string" ? DomUtils.textContent(parseDocument(campaign.description)).replace(/\s+/g, " ").trim() : "";
    const method = campaign.isAllPayments === false && !/\b(?:upi|credit|debit|net banking|wallet|card)\b/i.test(text)
      ? "Selected payment methods. Check the voucher terms." : "";
    const copy = text.length > 480 ? "See the voucher page for payment requirements and limits." : text;
    return records(campaign.actions).flatMap(action => {
      const percent = action.valueType === "PERCENTAGE" ? number(action.value) : undefined;
      const kind = action.type === "DISCOUNT_WITH_COUPON" && !/\bcashback\b/i.test(text)
        ? "upfront" : /\bcashback\b/i.test(short(action.type)) || /\bcashback\b/i.test(text) ? "cashback" : "promotion";
      const label = percent && percent <= 100 && kind !== "promotion"
        ? `${percent}%${kind === "upfront" ? " off" : " cashback"}` : short(campaign.title || campaign.overriddenShortDescription);
      if (!label) return [];
      const max = number(action.maxValue);
      const cap = max && kind !== "promotion"
        ? `Maximum ${kind === "cashback" ? "cashback" : "discount"} ${max.toLocaleString("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 })}.` : "";
      return [{ kind, label, terms: [copy, method, cap].filter(Boolean).join(" ") || undefined, startsAt, endsAt }];
    });
  });
}

function woohooTerms(row: RecordValue): VoucherDetails {
  const rawPrice = record(row.price);
  const price = rawPrice.type ? rawPrice : record(record(rawPrice.cpg)[""]);
  const min = number(price.min), max = number(price.max);
  const amounts = Array.isArray(price.denominations) ? price.denominations.flatMap(value => {
    const amount = number(value) ?? number(record(value).value);
    return amount === undefined ? [] : [{ value: amount }];
  }) : [];
  const offers = woohooOffers(row);
  return {
    ...(price.type === "RANGE" && min !== undefined && max !== undefined && max >= min ? { range: { min, max } } : {}),
    ...(amounts.length ? { amounts } : {}),
    ...(offers.length ? { offers } : {}),
    offer: !offers.length && short(row.offerShortDesc) ? `Advertised: ${plain(short(row.offerShortDesc))}` : undefined,
  };
}

export function parseWoohoo(html: string, store: "woohoo" | "smartbuyWoohoo" = "woohoo"): VoucherListing[] {
  const rows = new Map<string, VoucherListing>();
  function collect(value: unknown, depth: number) {
    if (depth > 12 || !value || typeof value !== "object") return;
    const row = record(value), name = short(row.name), slug = short(row.url);
    if (name && slugPattern.test(slug) && short(row.sku) && (record(row.currency).code === "INR" || record(record(row.price).currency).code === "INR")) {
      const previous = rows.get(slug)?.details, listing = woohooTerms(row);
      rows.set(slug, { ...voucherListing(store, slug, name, "catalogue"), details: { ...previous, ...listing,
        offer: listing.offer ?? previous?.offer } });
      return;
    }
    for (const child of Object.values(value)) collect(child, depth + 1);
  }
  collect(record(woohooState(html).appReducer), 0);
  return [...rows.values()];
}

const iciciProduct = (id: string, name: string, details: VoucherDetails): VoucherListing => ({
  id, name, store: "ishop", evidence: "bank terms", url: STOREFRONTS.ishop.url, source: URLS.ishopFaq, details,
});

export function iciciName(name: string): [string, string] {
  const normalized = name.toLowerCase().replace(/['’]/g, "").replace(/[^a-z\d]+/g, "-").replace(/^-|-$/g, "");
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
    rows.set(id, iciciProduct(id, name, { fee: `${fee[1]}% on credit or debit card payments` }));
  }
  const heading = body.indexOf("Monthly Limit (in ₹)");
  for (const line of heading < 0 ? [] : body.slice(heading + 1, heading + 21)) {
    const limit = /^([\w ]+):\s*([\d,]+)$/.exec(line);
    if (!limit) break;
    const [id, name] = iciciName(limit[1]);
    // ICICI's generic Amazon limit does not identify which variant it applies to.
    if (id === "amazon") continue;
    const previous = rows.get(id);
    rows.set(id, iciciProduct(id, name, { ...previous?.details, monthlyLimit: number(limit[2]) }));
  }
  return [...rows.values()];
}

type Tag = ReturnType<typeof DomUtils.getElementsByTagName>[number];
const hasClass = (node: Tag, ...names: string[]) => {
  const own = (node.attribs.class ?? "").split(/\s+/);
  return names.every(name => own.includes(name));
};
const byClass = (root: Pick<Tag, "children">, ...names: string[]) => DomUtils.findOne(node => hasClass(node, ...names), root.children);
const textOf = (node: Tag | null | undefined) => node ? short(DomUtils.textContent(node)) : "";

/** "6X Points / 0.25% iCash". Either half can be missing, and some vouchers show no rate at all. */
function ishopRate(label: string): IshopRate | undefined {
  if (!label) return {};
  const match = /^(?:(\d+)X Points)?(?:(?:^|\s*\/\s*)(\d+(?:\.\d+)?)% iCash)?$/i.exec(label);
  if (!match) return;
  const points = number(match[1]), iCash = number(match[2]);
  return { ...(points ? { points } : {}), ...(iCash ? { iCash } : {}) };
}

/** iShop's whole voucher list, from the page a signed-out visitor sees, with the heading each card carries. */
export function ishopCards(html: string): { heading: string; row: VoucherListing }[] {
  const rows = new Map<string, { heading: string; row: VoucherListing }>();
  const cards = DomUtils.findAll(node => hasClass(node, "brand-card"), parseDocument(html).children);
  for (const card of cards) {
    const heading = textOf(DomUtils.getElementsByTagName("h5", card)[0]);
    if (!heading) continue;
    const product = short(DomUtils.getElementsByTagName("img", card)[0]?.attribs.alt);
    const amount = number(/(?:INR|Rs\.?|₹|-)\s*([\d,]+)$/i.exec(product)?.[1]);
    const title = product.replace(/(?:\s*-)?\s*(?:(?:INR|Rs\.?|₹)\s*)?[\d,]+$/i, "").replace(/\s*e-?\s?(?:vou\w*|gift\s?card)$/i, "").trim();
    // "Swiggy" is really Swiggy Money, and "caratlane" is its silver range. Use the longer name where it adds one.
    const fuller = ` ${brandSearch(title)} `.includes(` ${brandSearch(heading)} `) && brandSearch(title) !== brandSearch(heading);
    const [fullId, name] = iciciName(fuller ? title : heading);
    const id = rows.has(fullId) ? iciciName(heading)[0] : fullId;
    if (!id || rows.has(id)) throw new Error(`iShop listed two vouchers that cardIQ can't tell apart: ${heading}.`);
    const label = textOf(byClass(card, "rewards-info")), rate = ishopRate(label);
    const alias = fuller ? heading : title;
    rows.set(id, { heading, row: { id, name, store: "ishop", evidence: "catalogue", url: URLS.ishop,
      ...(alias && brandSearch(alias) !== brandSearch(name) ? { alias } : {}),
      details: { listed: { amount, rate }, offer: rate ? undefined : `Advertised: ${label}` } } });
  }
  return [...rows.values()];
}
export const parseIshopList = (html: string) => ishopCards(html).map(card => card.row);

export const ishopProductUrl = (value: string | null) => {
  const url = URL.parse(value ?? "");
  return url?.origin === new URL(URLS.ishop).origin && /^\/shopping-vouchers-details\/[\w%=-]+$/.test(url.pathname) ? url.origin + url.pathname : undefined;
};

/** One view per voucher amount, because iShop sets the rate for each amount separately. */
function readIshopProduct(row: VoucherListing, body: string): VoucherDetails {
  const page = record(JSON.parse(body)), views = records(page.views);
  const amounts = new Map<number, IshopRate | undefined>(), unread = new Map<string, number[]>();
  const bare = (name: string) => brandSearch(name).replaceAll(" ", "");
  let redeem = "";
  for (const view of views) {
    const doc = parseDocument(typeof view.html === "string" ? view.html : "");
    const rupees = (...names: string[]) => number(textOf(byClass(doc, ...names)).replace(/^₹\s*/, ""));
    const price = rupees("prodPoints");
    if (!price || (byClass(doc, "denom-pill") && rupees("denom-pill", "active") !== price)) {
      throw new Error("iShop showed a price that doesn't match the amount picked.");
    }
    // The strip of similar vouchers below carries other brands' rates, so read only this voucher's own card.
    const own = byClass(doc, "left-layoutWidth");
    if (!own) throw new Error("iShop did not return the requested voucher.");
    if (![row.name, row.alias ?? ""].map(bare).includes(bare(textOf(byClass(doc, "brand-name"))))) throw new Error("iShop opened a different voucher.");
    const label = textOf(byClass(own, "rewards-info")), rate = ishopRate(label);
    amounts.set(price, rate);
    if (!rate) unread.set(label, [...(unread.get(label) ?? []), price]);
    redeem ||= textOf(byClass(doc, "redeem-text"));
  }
  if (!amounts.size) throw new Error("iShop did not return any voucher amounts.");
  const terms = typeof page.terms === "string" ? page.terms : "";
  return { amounts: [...amounts].map(([value, rate]) => ({ value, ...(rate ? { rate } : {}) })), stale: undefined,
    offers: unread.size ? [...unread].map(([label, values]) => ({ kind: "promotion", label, amounts: values })) : undefined,
    validity: /validity period[^.\n]*?\bis\s+(?:for\s+)?(\d+\s+(?:day|month|year)s?)\b/i.exec(terms)?.[1],
    restrictions: short(/^.*\b(?:only one|multiple|maximum)\b.*\b(?:order|bill|transaction|purchase)\b.*$/im.exec(terms)?.[0]) || undefined,
    redemption: { "Online": "Online", "In-Store": "In store", "Online In-Store": "Online and in store", "In-Store Online": "Online and in store" }[redeem] ?? (redeem || undefined) };
}

const redemption = (value: unknown) => ({ ON: "Online", OFF: "In store", B: "Online and in store" }[short(value)] ?? (short(value) || undefined));
const amountStock = (value: unknown): "available" | "sold out" | undefined => {
  const quantity = number(value, true);
  if (quantity !== undefined) return quantity === 0 ? "sold out" : "available";
};

export function readVoucherDetail(row: VoucherListing, html: string): { name: string; details: VoucherDetails } {
  if (row.store === "ishop") return { name: row.name, details: readIshopProduct(row, html) };
  if (row.store === "woohoo" || row.store === "smartbuyWoohoo") {
    const state = woohooState(html);
    const product = record(record(state.appReducer).product);
    const name = short(product.name);
    if (!name || short(product.relativeUrl) !== row.id || record(record(product.price).currency).code !== "INR") {
      throw new Error("Woohoo did not return the requested voucher in INR.");
    }
    return { name, details: { ...woohooTerms(product), validity: plain(short(product.expiry)) || undefined,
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
    const modes = record(info.spcsproductStore);
    // Both arrays can exist on the page even when its accelerated checkout tab is absent.
    const acceleratedTab = brand.active_spc === "SPC" || /class="[^"]*\btiteltextTAb\b[^"]*">\s*Accelerated Rewards\s*</i.test(html);
    const acceleratedAmounts = [...new Set(records(modes.SPC).flatMap(product => {
      const value = number(product.price);
      return value && amountStock(product.available_qty) === "available" ? [value] : [];
    }))];
    const accelerated = acceleratedTab && acceleratedAmounts.length > 0;
    const offers = new Map<string, VoucherOffer>();
    for (const [checkout, products] of [["instadeal", modes.NOSPC], ["accelerated", accelerated ? modes.SPC : []]] as const) for (const product of records(products)) {
      const label = plain(short(product.default_offer_display_text));
      const value = number(product.price);
      if (!label || !value || amountStock(product.available_qty) === "sold out") continue;
      const kind = product.default_offer_type === "DIS" && /%\s*off\b/i.test(label) && !/cashback/i.test(label) ? "upfront" : "promotion";
      const terms = plain(short(product.default_offer_tnc));
      const key = JSON.stringify([label, terms, kind, checkout]);
      const amounts = [...new Set([...(offers.get(key)?.amounts ?? []), value])];
      offers.set(key, { kind, checkout, label, amounts, terms: terms || undefined });
    }
    const fee = number(brand.service_charge);
    const productName = row.id === "amazon-gift-vouchers" && name.toLowerCase() === "amazon" ? "Amazon Pay" : name;
    return { name: productName, details: { amounts, range: min && max && max >= min ? { min, max } : undefined,
      offers: [...offers.values()], offer: undefined, rewards: undefined, accelerated,
      acceleratedAmounts: accelerated ? acceleratedAmounts : undefined,
      fee: fee ? `${fee}% published by the storefront · Check payment and tax at checkout` : undefined,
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
