import { VOUCHER_LIMITS } from "../voucher-limits/rules";
import { brandSearch, type VoucherListing } from "./catalog";

export function activeVoucherOffers(row: VoucherListing, now: number) {
  return (row.details?.offers ?? []).filter(offer =>
    (!offer.startsAt || Date.parse(offer.startsAt) <= now) && (!offer.endsAt || Date.parse(offer.endsAt) >= now));
}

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
    const excluded = spec.noBonusBrands && day >= spec.noBonusBrands.from && spec.noBonusBrands.match.test(variant);
    if (excluded) return ["1X base on Emeralde Private if eligible · no iShop bonus on this voucher"];
    if (/\bamazon\b/.test(variant) && !/\bamazon (?:shopping|fresh|prime|pay)\b/.test(variant)) {
      return ["Emeralde Private · reward rate needs the exact Amazon voucher type"];
    }
    return [`${spec.voucherTimes}X Emeralde Private · eligible iShop checkout, subject to bonus limits`];
  }
  return ["Regular card rewards if eligible"];
}
