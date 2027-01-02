import { categorizeFull } from "./categorize";
import { resolveTxnCategory, type CategoryAliases, type CategoryPair } from "./category-taxonomy";
import { cleanMerchant, earlierName, recleanName } from "./merchant-clean";

/** A rule the user saved by renaming or filing a merchant (merchant_mappings). */
export type MerchantRule = {
  raw_name: string;
  normalized_name: string;
  category?: string | null;
  subcategory?: string | null;
};

/** What of a receipt says which charge it belongs to, and whether that is settled. */
export type ReceiptLink = { merchant_name?: string | null; txn_id?: string | null; duplicate_of?: string | null; review_status?: string | null };

/** Swiggy bills Instamart groceries under its own name, so only the receipt tells them apart. */
export const SWIGGY = "Swiggy";
export const isInstamartReceipt = (o: ReceiptLink) =>
  /^(?:swiggy\s*)?instamart$/i.test(o.merchant_name?.trim() ?? "") && !!o.txn_id && !o.duplicate_of && o.review_status === "confirmed";

export type MerchantRules = { byKey: Map<string, MerchantRule>; byName: Map<string, MerchantRule> };

// A rename saves "Uncategorized" when no category was picked. That isn't a choice.
const chose = (rule: MerchantRule | undefined) => !!rule?.category && rule.category !== "Uncategorized";

export function merchantRules(rows: readonly MerchantRule[] | null | undefined): MerchantRules {
  const byKey = new Map<string, MerchantRule>(), byName = new Map<string, MerchantRule>();
  for (const rule of rows ?? []) {
    byKey.set(rule.raw_name.toLowerCase(), rule);
    const name = rule.normalized_name.toLowerCase();
    if (chose(rule) && !byName.has(name)) byName.set(name, rule);
  }
  return { byKey, byName };
}

/** The user's rule for what the bank printed, whichever name it was saved under. */
export function findMerchantRule(raw: string | null | undefined, rules: MerchantRules): MerchantRule | undefined {
  for (const key of [raw, cleanMerchant(raw), earlierName(raw)]) {
    const rule = key ? rules.byKey.get(key.toLowerCase()) : undefined;
    if (rule) return rule;
  }
  return undefined;
}

/**
 * What a charge is called and where it is filed. Every path that turns a bank
 * email or statement line into a transaction uses this one function: eight
 * copies of it had drifted, and most of them dropped the subcategory.
 *
 * The user's rule for this name wins. Failing that the keyword rules decide,
 * and the user's own choice for the same shop under another name fills in what
 * they leave open. `saved` is the name already on the charge, for one whose
 * original text can't be read.
 */
export function fileMerchant(
  raw: string | null | undefined,
  rules: MerchantRules,
  aliases: CategoryAliases,
  saved?: string | null,
): { merchant: string | null } & CategoryPair {
  const rule = findMerchantRule(raw ?? saved, rules);
  const merchant = rule?.normalized_name ?? cleanMerchant(raw) ?? recleanName(saved);
  if (chose(rule)) return { merchant, ...resolveTxnCategory(rule, categorizeFull(merchant), aliases) };

  const ruled = resolveTxnCategory(null, categorizeFull(merchant), aliases);
  const same = merchant ? rules.byName.get(merchant.toLowerCase()) : undefined;
  if (same) {
    const theirs = resolveTxnCategory(same, ruled, aliases);
    if (ruled.category === "Uncategorized" || (ruled.category === theirs.category && !ruled.subcategory)) {
      return { merchant, ...theirs };
    }
  }
  return { merchant, ...ruled };
}
