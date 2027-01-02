import { fmtRupees } from "../format";
import { noBonusBrands } from "../voucher-limits/limits";
import { VOUCHER_LIMITS } from "../voucher-limits/rules";
import { brandSearch, type IshopRate, type VoucherListing } from "./catalog";

export function activeVoucherOffers(row: VoucherListing, now: number) {
  return (row.details?.offers ?? []).filter(offer =>
    (!offer.startsAt || Date.parse(offer.startsAt) <= now) && (!offer.endsAt || Date.parse(offer.endsAt) >= now));
}

/** iShop sets a rate for each voucher amount. Amounts that pay the same share a group, best first; 0 means none shown. */
function ishopGroups(row: VoucherListing, kind: keyof IshopRate) {
  const { amounts = [], listed } = row.details ?? {};
  const checked = amounts.length > 0 && amounts.every(amount => amount.rate);
  const source = checked ? amounts.map(({ value, rate }) => ({ value, rate }))
    : listed?.rate ? [{ value: listed.amount, rate: listed.rate }] : [];
  const groups = new Map<number, number[]>();
  for (const { value, rate } of source) {
    const pays = rate?.[kind] ?? 0;
    groups.set(pays, [...(groups.get(pays) ?? []), ...(value ? [value] : [])]);
  }
  return [...groups].sort(([a], [b]) => b - a).map(([pays, values]) => ({ pays,
    on: (checked ? groups.size > 1 : values.length > 0) ? ` on ${values.sort((a, b) => a - b).map(fmtRupees).join(", ")}${checked ? "" : " · other amounts unchecked"}` : "" }));
}

/** iCash is earned by paying with ICICI Net Banking, in place of card points. */
export const ishopCash = (row: VoucherListing): string[] =>
  ishopGroups(row, "iCash").filter(group => group.pays > 0).map(({ pays, on }) => `${pays}% iCash${on}`);

/** A portal's bonus is a checkout option, separate from card base earn and cash offers. */
export function voucherRewards(row: VoucherListing, day: string): string[] {
  if (row.store === "smartbuy" || row.store === "smartbuyWoohoo") {
    const spec = VOUCHER_LIMITS.hdfc_infinia;
    const accelerated = `${spec.voucherTimes}X Infinia · eligible SmartBuy checkout, subject to bonus limits`;
    if (row.store === "smartbuyWoohoo") return [accelerated];
    const hasDeal = row.details?.offers?.some(offer => offer.checkout === "instadeal") || /^Insta Deals:/i.test(row.details?.offer ?? "");
    const choices = row.details?.accelerated === true ? [accelerated] : row.details?.accelerated === false
      ? ["Accelerated checkout unavailable in the last product check"] : ["Accelerated checkout eligibility unchecked"];
    if (hasDeal) choices.push("1X base Infinia · Insta Deals checkout");
    return choices;
  }
  if (row.store === "ishop") {
    if (row.evidence === "purchase history") return ["Current iShop card rewards unchecked"];
    const spec = VOUCHER_LIMITS.icici_emeralde_private_metal;
    const variant = brandSearch(`${row.id} ${row.name}`);
    // What iShop shows on the voucher today beats the dated list, which is only for vouchers with no rate to read.
    const groups = ishopGroups(row, "points");
    if (groups.length) return groups.map(({ pays, on }) => pays > 0
      ? `${pays}X Emeralde Private${on} · eligible iShop checkout, subject to bonus limits`
      : `No iShop points bonus${on} · 1X base on Emeralde Private if eligible`);
    if (noBonusBrands(spec, day)?.match.test(variant)) return ["1X base on Emeralde Private if eligible · no iShop bonus on this voucher"];
    if (row.evidence === "catalogue") return ["iShop’s points rate couldn’t be read · check it at checkout"];
    if (/\bamazon\b/.test(variant) && !/\bamazon (?:shopping|fresh|prime|pay)\b/.test(variant)) {
      return ["Emeralde Private · reward rate needs the exact Amazon voucher type"];
    }
    return [`${spec.voucherTimes}X Emeralde Private · eligible iShop checkout, subject to bonus limits`];
  }
  return ["Regular card rewards if eligible"];
}
