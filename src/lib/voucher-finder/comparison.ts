import { fmtDate, fmtRupees } from "../format";
import { istDay } from "../rewards/dates";
import { noBonusBrands } from "../voucher-limits/limits";
import { VOUCHER_LIMITS } from "../voucher-limits/rules";
import { allowed, brandSearch, findVouchers, pageRead, storefronts, type IshopRate, type Storefront, type VoucherCatalogue, type VoucherListing, type VoucherOffer } from "./catalog";

/** One side of the choice at checkout. `rank` orders it: above 0 is a benefit, 0 is not checked yet, -1 is none. */
export type Benefit = { value: string; how?: string; rank: number };
const NONE: Benefit = { value: "None", rank: -1 };
const UNCHECKED: Benefit = { value: "Not checked", rank: 0 };

/** The same short fields for every voucher at every shop. Anything longer goes in `notes`. */
export type VoucherFacts = {
  row: VoucherListing;
  rewards: Benefit;
  money: Benefit;
  /** The shop's other offers on this voucher, best first. */
  others: Benefit[];
  works: string;
  amounts: string;
  valid: string;
  checkedAt?: string;
  soldOut: boolean;
  tags: string[];
  notes: { label: string; text: string }[];
};
export type OfferLine = { id: string; value: string; how: string; amounts: string; url: string; rank: number };
export type ShopRow = { facts: VoucherFacts; more: OfferLine[] };
/** The best of each side across the shops, or 0 when there is nothing to compare. */
export type BrandGroup = { id: string; brand: string; shops: ShopRow[]; bestRewards: number; bestMoney: number };

export function activeVoucherOffers(row: VoucherListing, now: number) {
  return (row.details?.offers ?? []).filter(offer =>
    (!offer.startsAt || Date.parse(offer.startsAt) <= now) && (!offer.endsAt || Date.parse(offer.endsAt) >= now));
}

const inOrder = (values: number[]) => [...new Set(values)].sort((a, b) => a - b);
function span(values: number[]): string {
  const sorted = inOrder(values);
  return sorted.length > 1 ? `${fmtRupees(sorted[0])}–${fmtRupees(sorted.at(-1)!)}` : sorted.length ? `${fmtRupees(sorted[0])} only` : "";
}
const either = (words: string[]) => words.length > 1 ? `${words.slice(0, -1).join(", ")} or ${words.at(-1)}` : words[0] ?? "";
const percentOf = (text: string) => Number(/(\d+(?:\.\d+)?)\s*%/.exec(text)?.[1] ?? 0);

/** What is on sale now. An amount sold out when checked doesn't count. */
function amountsOf(row: VoucherListing) {
  const { amounts = [], range } = row.details ?? {};
  const selling = inOrder(amounts.filter(amount => amount.stock !== "sold out").map(amount => amount.value));
  const gone = inOrder(amounts.filter(amount => amount.stock === "sold out").map(amount => amount.value)).filter(value => !selling.includes(value));
  const text = range ? range.min === range.max ? `${fmtRupees(range.min)} only` : `${fmtRupees(range.min)}–${fmtRupees(range.max)}` : span(selling);
  return { selling, gone, text, soldOut: !text && gone.length > 0 };
}

const PAY: [RegExp, string][] = [[/\bcredit card\b/i, "Credit card"], [/\bdebit card\b/i, "Debit card"], [/\bupi\b/i, "UPI"], [/\bnet ?banking\b/i, "Net Banking"], [/\bwallet\b/i, "Wallet"]];
/** "Any card, UPI + 3 more". Cards come first, because they are what KP compares. */
function waysToPay(offer: VoucherOffer): { short: string; full: string } {
  const named = PAY.filter(([pattern]) => (offer.pay ?? [allowed(offer.terms)]).some(text => pattern.test(text))).map(([, way]) => way);
  const ways = [...named, ...(offer.pay ?? []).filter(way => !PAY.some(([pattern]) => pattern.test(way)))];
  const cards = ways.includes("Credit card") && ways.includes("Debit card");
  const list = cards ? ["Any card", ...ways.filter(way => !/ card$/.test(way))] : ways;
  return { full: either(list), short: list.length > 3 ? `${list.slice(0, 2).join(", ")} + ${list.length - 2} more` : either(list) };
}

/** How to get an offer, in a few words: the way to pay, the code, then any catch. */
function howToGet(offer: VoucherOffer, selling: number[]): string {
  const terms = offer.terms ?? "";
  const back = offer.kind === "cashback" && (/\brupay\b.*\bgift card\b/i.test(terms) ? "paid as a RuPay gift card" : /\b(?:woohoo|loyalty) (?:loyalty )?points\b/i.test(terms) ? "paid as Woohoo points" : "");
  const rupees = (pattern: RegExp) => { const found = pattern.exec(terms)?.[1]; return found && fmtRupees(Number(found.replaceAll(",", ""))); };
  const over = rupees(/\borders? (?:value )?of (?:Rs\.?|₹)\s*(\d+(?:,\d+)*) (?:and above|or more)/i) ?? rupees(/\borders? with a final payable value of (?:Rs\.?|₹)\s*(\d+(?:,\d+)*) or more/i)
    ?? rupees(/\bminimum (?:order|cart|purchase)(?: value)?(?: of)? (?:Rs\.?|₹)\s*(\d+(?:,\d+)*)/i);
  const upTo = rupees(/\border value of up to (?:Rs\.?|₹)\s*(\d+(?:,\d+)*)/i);
  // The number must end here: "Rs.5,000 and above" is a minimum, and part of it is not a price.
  const flat = over ? undefined : rupees(/\border value of (?:Rs\.?|₹)\s*(\d+(?:,\d+)*)(?!,?\d| and above| or more)/i), cap = /Maximum (?:cashback|discount) ₹([\d,]+(?:\.\d+)?)/.exec(terms)?.[1];
  const code = /\bcode:?\s+([A-Z\d]{3,})\b/.exec(terms)?.[1];
  const on = inOrder(offer.amounts ?? []);
  return [
    offer.checkout === "instadeal" && "Insta Deals",
    /\bEMI\b/.test(allowed(terms)) ? "EMI only" : waysToPay(offer).short,
    code && `code ${code}`,
    /\bauto-?\s?applied\b/i.test(terms) && "applied by itself",
    on.length > 0 && selling.some(value => !on.includes(value)) && (on.length > 3 ? span(on) : either(on.map(fmtRupees))) + (on.length > 3 ? " vouchers" : " only"),
    /\bnew (?:users|customers)\b|\bfirst[- ]time (?:users|customers|buyers)\b/i.test(terms) && "new customers only",
    /\bonce per (?:customer|user)\b/i.test(terms) && "once per customer",
    over && `orders from ${over}`, upTo && `orders up to ${upTo}`, flat && `on a ${flat} order`,
    cap && `up to ₹${cap}`, /\bonly on web\b/i.test(terms) && "website only", back,
  ].filter(Boolean).join(" · ").replace(/^(?!e-)[a-z]/, letter => letter.toUpperCase());
}

/** An offer as a benefit. Ones with a catch, or paid back later, rank below a plain discount. */
function offerBenefit(offer: VoucherOffer, selling: number[]): Benefit {
  const free = /\bfree\b.*\bgift card\b/i.test(offer.label), back = offer.kind === "cashback" || /\bcashback\b/i.test(offer.label);
  const percent = percentOf(offer.label) || (/₹|\brs\b/i.test(offer.label) ? 0 : percentOf(/\d[\d.]*\s*% (?:instant |flat |extra )*(?:discount|off|cashback)\b/i.exec(allowed(offer.terms))?.[0] ?? ""));
  const known = percent > 0 && (free || back || offer.kind === "upfront" || /\b(?:off|discount)\b/i.test(offer.label));
  const how = howToGet(offer, selling) || undefined;
  // No rate to compare, so it is listed in full and never counts as the better deal.
  if (!known) return { value: offer.label, how, rank: 0 };
  const easy = !free && !back && !/\bEMI\b/i.test(allowed(offer.terms)) && !/\b(?:new|first[- ]time) (?:users|customers|buyers)\b|\bonce per (?:customer|user)\b/i.test(offer.terms ?? "");
  return { value: `${/\bup to\b/i.test(offer.label) ? "Up to " : ""}${percent}% ${free ? "free gift card" : back ? "cashback" : "off"}`, how, rank: easy ? percent : percent / 1000 };
}

/** iShop sets a rate for each amount. The best one is the headline, and the rest are listed in the notes. */
function ishopBest(row: VoucherListing, kind: keyof IshopRate): { pays: number; varies: boolean; on?: string } | undefined {
  const { amounts = [], listed } = row.details ?? {};
  const everyRate = amounts.length > 0 && amounts.every(amount => amount.rate);
  const rates = everyRate ? amounts.map(amount => amount.rate?.[kind] ?? 0) : listed?.rate ? [listed.rate[kind] ?? 0] : [];
  // iShop's list gives the rate of one amount. Until the page is read, that is the only one known.
  const on = !everyRate && listed?.amount && !(amounts.length === 1 && amounts[0].value === listed.amount) ? `on ${fmtRupees(listed.amount)}` : undefined;
  if (rates.length) return { pays: Math.max(...rates), varies: new Set(rates).size > 1, on };
}

/** What paying with the shop's own card earns, in place of Money Off. Ordinary card points aren't a benefit of the shop. */
function acceleratedRewards(row: VoucherListing, offers: VoucherOffer[], day: string): Benefit {
  if (row.store === "smartbuy" || row.store === "smartbuyWoohoo") {
    const { accelerated, acceleratedAmounts = [] } = row.details ?? {};
    if (row.store === "smartbuy" && !accelerated) return accelerated === false ? NONE : UNCHECKED;
    const times = VOUCHER_LIMITS.hdfc_infinia.voucherTimes, { selling } = amountsOf(row), on = inOrder(acceleratedAmounts);
    const extra = Math.max(0, ...offers.filter(offer => offer.checkout === "accelerated").map(offer => percentOf(offer.label)));
    return { value: `${times}X`, rank: times, how: ["Infinia", extra > 0 && `plus ${extra}% off`,
      on.length > 0 && selling.some(value => !on.includes(value)) && span(on)].filter(Boolean).join(" · ") };
  }
  if (row.store !== "ishop") return NONE;
  if (row.evidence === "purchase history") return UNCHECKED;
  const spec = VOUCHER_LIMITS.icici_emeralde_private_metal, variant = brandSearch(`${row.id} ${row.name}`);
  // What iShop shows on the voucher today beats the dated list, which is only for vouchers with no rate to read.
  const best = ishopBest(row, "points");
  if (best) return best.pays > 0 ? { value: `${best.varies ? "Up to " : ""}${best.pays}X`, how: ["Emeralde", best.on].filter(Boolean).join(" · "), rank: best.pays } : best.on ? { ...NONE, how: best.on } : NONE;
  if (noBonusBrands(spec, day)?.match.test(variant)) return NONE;
  // ICICI's plain "Amazon" doesn't say which Amazon voucher it means, and they earn different rates.
  if (row.evidence === "catalogue" || (/\bamazon\b/.test(variant) && !/\bamazon (?:shopping|fresh|prime|pay)\b/.test(variant))) return UNCHECKED;
  return { value: `${spec.voucherTimes}X`, how: "Emeralde", rank: spec.voucherTimes };
}

/** Everything that takes money off, best first. iShop's iCash counts: it replaces card points and is spent on iShop. */
function moneyOff(row: VoucherListing, offers: VoucherOffer[]): Benefit[] {
  const { selling } = amountsOf(row), legacy = row.details?.offer;
  // Insta Deals line saved before offers were read one by one.
  const all = offers.length || !legacy || !percentOf(legacy) ? offers
    : [{ kind: "upfront" as const, label: legacy, ...(/^Insta Deals:/i.test(legacy) ? { checkout: "instadeal" as const } : {}) }];
  const cash = row.store === "ishop" ? ishopBest(row, "iCash") : undefined;
  return [
    ...(cash && cash.pays > 0 ? [{ value: `${cash.varies ? "Up to " : ""}${cash.pays}% iCash`, how: ["Net Banking", cash.on].filter(Boolean).join(" · "), rank: cash.pays }] : []),
    ...all.filter(offer => offer.checkout !== "accelerated").map(offer => offerBenefit(offer, selling)),
  ].sort((a, b) => b.rank - a.rank);
}

/** "365 Days from the date of activation", "Upto 12 Months" and "valid till 17-08-2027" in one short form. */
export function shortValidity(text: string | undefined): string | undefined {
  const till = /\b(\d{1,2})[-/](\d{1,2})[-/](\d{4})\b/.exec(text ?? ""), whichever = /\bwhichever is earlier\b/i.test(text ?? "");
  if (till && !whichever) return `Until ${fmtDate(`${till[3]}-${till[2].padStart(2, "0")}-${till[1].padStart(2, "0")}`)}`;
  const length = /(\d+)\s*(day|month|ye?a?r)/i.exec(text ?? "");
  if (!length) return text;
  const both = /\b(\d+)\s*ye?a?rs?\s*(?:and|,|&)?\s*(\d+)\s*months?\b/i.exec(text ?? "");
  if (both) return `${Number(both[1]) * 12 + Number(both[2])}\u00a0months`;
  const count = Number(length[1]), unit = length[2].toLowerCase().startsWith("y") ? "year" : length[2].toLowerCase();
  const [n, word] = (unit === "day" && (count === 365 || count === 366)) || (unit === "year" && count === 1) ? [12, "month"] : [count, unit];
  // The space inside "12 months" never breaks, so a narrow column splits after "Up to".
  return `${whichever || /\bup ?to\s*$/i.test(text!.slice(0, length.index)) ? "Up to " : ""}${n}\u00a0${word}${n === 1 ? "" : "s"}`;
}

function notesOf(row: VoucherListing, offers: VoucherOffer[]): VoucherFacts["notes"] {
  const { amounts = [], fee, monthlyLimit, restrictions, offer } = row.details ?? {}, { selling, gone } = amountsOf(row);
  const rates = new Map<string, number[]>();
  for (const { value, rate } of amounts) {
    const pays = rate && (either([rate.points ? `${rate.points}X` : "", rate.iCash ? `${rate.iCash}% iCash` : ""].filter(Boolean)) || "no benefit");
    if (pays) rates.set(pays, [...(rates.get(pays) ?? []), value]);
  }
  const unread = offer && !percentOf(offer) ? offer.replace(/^Advertised:\s*/i, "") : "";
  return [
    { label: "Amounts", text: rates.size > 1 ? [...rates].map(([pays, on]) => `${inOrder(on).map(fmtRupees).join(", ")}: ${pays}`).join(" · ") : selling.length > 2 ? selling.map(fmtRupees).join(", ") : "" },
    ...offers.map(pay => ({ label: pay.label, text: waysToPay(pay).short === waysToPay(pay).full ? "" : waysToPay(pay).full })),
    { label: "Other amounts", text: row.store === "ishop" && ishopBest(row, "points")?.on ? "Rates not checked yet" : "" },
    { label: "Sold out", text: selling.length || row.details?.range ? gone.map(fmtRupees).join(", ") : "" },
    { label: "Fee", text: fee?.replace(" published by the storefront · Check payment and tax at checkout", " added at checkout, plus tax") ?? "" },
    { label: "Monthly limit", text: monthlyLimit ? fmtRupees(monthlyLimit) + (row.store === "ishop" ? ` in ICICI’s FAQ${selling.some(value => value > monthlyLimit) ? ", though iShop sells bigger ones" : ""}` : "") : "" },
    { label: "Rules", text: restrictions ?? "" },
    { label: "Shop says", text: row.store === "ishop" ? unread : "" },
    { label: "Last bought", text: row.previouslyBoughtAt ? fmtDate(istDay(new Date(row.previouslyBoughtAt))) : "" },
  ].filter(note => note.text);
}

const WORKS: Record<string, string> = { "Online and in store": "Online + store" };

export function voucherFacts(row: VoucherListing, now: number, listedAt?: string): VoucherFacts {
  const { details } = row, offers = activeVoucherOffers(row, now), money = moneyOff(row, offers), { text, soldOut } = amountsOf(row);
  const read = pageRead(row), unstated = read ? "Not stated" : "Not checked";
  // Gyftr's nightly list names every voucher on offer, so one it lists without a discount has none.
  const noOffers = row.store === "ishop" ? Boolean(ishopBest(row, "iCash")) : (read && !details?.stale) || (row.store === "gyftr" && row.evidence === "catalogue");
  const fee = percentOf(details?.fee ?? ""), unclear = money[0]?.rank === 0;
  return {
    row, rewards: acceleratedRewards(row, offers, istDay(new Date(now))),
    money: unclear ? { value: "See offer", rank: 0 } : money[0] ?? (noOffers ? NONE : UNCHECKED), others: unclear ? money : money.slice(1),
    works: details?.redemption ? WORKS[details.redemption] ?? details.redemption : unstated,
    amounts: text || (soldOut ? "Sold out" : unstated), soldOut,
    valid: shortValidity(details?.validity) ?? unstated,
    checkedAt: details?.checkedAt ?? (row.evidence === "catalogue" && (money.length || details?.listed) ? listedAt : undefined),
    tags: [soldOut && "Sold out", fee > 0 ? `${fee}% fee` : details?.fee && "Card fee", details?.plastic && "Plastic card", row.unlisted && "Not on iShop now"].filter(tag => typeof tag === "string"),
    notes: notesOf(row, offers),
  };
}

// "Omni", "Qc" and "Clp" are the shops' own codes for where or how a card is sold.
const ENDING = /[\s(–-]+(?:(?:instant|gift|e-?gift|physical|bogo|buy one get one|b2b|b2c|omni|edition|qc|s?clp|(?:e-?)?cards?|(?:e-?)?vouchers?|(?:rs\.?|inr|₹)\s*[\d,]+)\)?)$/i;
/** "Decathlon E-Gift Card - BOGO" and "Decathlon Gift Instant Voucher" are both Decathlon. */
export function brandOf(name: string): string {
  const whole = name.trim();
  let brand = whole;
  for (let next = brand.replace(ENDING, ""); next && next !== brand; next = brand.replace(ENDING, "")) brand = next.replace(/[\s(–-]+e?$/i, "").trim();
  return !brand || ENDING.test(` ${brand}`) ? whole : brand;
}
const SPECIAL = /\bbogo\b|\bbuy one get one\b|\bb2b\b|\bphysical\b|\b(?:rs\.?|inr)\s*\d/i;

export const sortChoices = { rewards: "Accelerated Rewards first", money: "Money Off first", recent: "Last checked first" } as const;
export type VoucherSort = keyof typeof sortChoices;
const SORTS: Record<VoucherSort, (a: VoucherFacts, b: VoucherFacts) => number> = {
  rewards: (a, b) => b.rewards.rank - a.rewards.rank || b.money.rank - a.money.rank,
  money: (a, b) => b.money.rank - a.money.rank || b.rewards.rank - a.rewards.rank,
  recent: (a, b) => (b.checkedAt ?? "").localeCompare(a.checkedAt ?? ""),
};

/** Sold out, or bought before and no longer sold there. */
const unavailable = (facts: VoucherFacts) => facts.soldOut || facts.row.unlisted === true;

const reachOf = (row: VoucherListing): [number, number] | undefined => {
  const { range } = row.details ?? {}, { selling } = amountsOf(row);
  return range ? [range.min, range.max] : selling.length ? [selling[0], selling.at(-1)!] : undefined;
};

/** One row for a shop. Its ordinary voucher leads, and its other offers and listings fold under it. */
function shopRow(listings: VoucherFacts[], sort: VoucherSort): ShopRow {
  const plain = (facts: VoucherFacts) => Number(!facts.row.details?.plastic && !SPECIAL.test(facts.row.name));
  const [facts, ...rest] = listings.sort((a, b) => Number(unavailable(a)) - Number(unavailable(b)) || plain(b) - plain(a) ||
    Number(pageRead(b.row)) - Number(pageRead(a.row)) || SORTS[sort](a, b) || a.row.id.localeCompare(b.row.id));
  const lines = (from: VoucherFacts, benefits: Benefit[]) => benefits.map(({ value, how = "", rank }) => ({ value, how, rank, amounts: from.amounts, url: from.row.url, reach: reachOf(from.row) }));
  const own = lines(facts, [facts.rewards, facts.money]), all = [...own, ...lines(facts, facts.others), ...rest.flatMap(other => {
    const benefits = [...[other.rewards, other.money].filter(benefit => benefit.rank > 0), ...other.others];
    const kind = other.row.details?.plastic ? "Plastic card" : other.row.name;
    return lines(other, benefits.length ? benefits.map(benefit => other.row.details?.plastic ? { ...benefit, how: [kind, benefit.how].filter(Boolean).join(" · ") } : benefit)
      : [{ value: other.rewards.rank === 0 || other.money.rank === 0 ? "Not checked" : "No offer", how: kind, rank: 0 }]);
  })];
  // Shops list one offer under several names. Say it again only if it reaches an amount the first one doesn't.
  const more = all.filter((line, i) => !all.slice(0, i).some(before => before.value === line.value && before.how === line.how &&
    (line.reach ? before.reach && before.reach[0] <= line.reach[0] && before.reach[1] >= line.reach[1] : !before.reach))).filter(line => !own.includes(line));
  return { facts, more: more.sort((a, b) => b.rank - a.rank).map(({ reach: _, ...line }, i) => ({ id: `${i} ${line.url}`, ...line })) };
}

/** The search results: one group per brand, one row per shop that sells it. */
export function compareVouchers(catalogue: VoucherCatalogue, query: string, store: Storefront | undefined, sort: VoucherSort, now: number): BrandGroup[] {
  const key = (text: string) => brandSearch(text).replaceAll(" ", "");
  const groups = new Map<string, Map<Storefront, VoucherFacts[]>>();
  for (const row of findVouchers(catalogue, query, store)) {
    const id = key(brandOf(row.name)) || row.id, shops = groups.get(id) ?? new Map<Storefront, VoucherFacts[]>();
    shops.set(row.store, [...(shops.get(row.store) ?? []), voucherFacts(row, now, catalogue.stores[row.store]?.checkedAt)]);
    groups.set(id, shops);
  }
  const wanted = key(query), near = (id: string) => id === wanted ? 0 : id.startsWith(wanted) ? 1 : 2;
  return [...groups].map(([id, shops]): BrandGroup => {
    const rows = [...shops.values()].map(listings => shopRow(listings, sort))
      .sort((a, b) => Number(unavailable(a.facts)) - Number(unavailable(b.facts)) || SORTS[sort](a.facts, b.facts) || storefronts.indexOf(a.facts.row.store) - storefronts.indexOf(b.facts.row.store));
    // A name made up from a web address ("Bigbasket") loses to one the shop wrote itself.
    const named = rows.find(shop => shop.facts.row.evidence === "catalogue") ?? rows[0];
    const onSale = rows.filter(shop => !unavailable(shop.facts));
    // "Best" means something only when there is another shop to beat.
    const best = (side: "rewards" | "money") => onSale.length > 1 ? Math.max(0, ...onSale.map(shop => shop.facts[side].rank)) : 0;
    return { id, brand: brandOf(named.facts.row.name), shops: rows, bestRewards: best("rewards"), bestMoney: best("money") };
  }).sort((a, b) => near(a.id) - near(b.id) || a.brand.localeCompare(b.brand, "en-IN"));
}
