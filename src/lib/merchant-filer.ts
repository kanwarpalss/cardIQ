import type { SupabaseClient } from "@supabase/supabase-js";
import { loadCategoryAliases } from "./category-taxonomy-store";
import { fileMerchant, findMerchantRule, isInstamartReceipt, merchantRules, SWIGGY, type MerchantRule, type ReceiptLink } from "./merchant-file";
import { isMissingColumnError } from "./supabase/errors";

type Sb = SupabaseClient<any, any, any>;

/** The columns of a charge that say who was paid and where it is filed. */
export type Filed = { merchant: string | null; category: string; subcategory?: string | null };
export type Filer = {
  /** Spread the result straight into a transactions row. */
  (raw: string | null | undefined, saved?: string | null): Filed;
  hasRule(raw: string | null | undefined): boolean;
};

/**
 * Loads the user's own rules once and returns fileMerchant() for them. A failed
 * read stops the caller: carrying on would save charges as if he had no rules.
 */
export async function loadMerchantFiler(sb: Sb, userId: string): Promise<Filer> {
  const read = (columns: string) => sb.from("merchant_mappings").select(columns).eq("user_id", userId);
  const [first, aliases] = await Promise.all([
    read("raw_name, normalized_name, category, subcategory"),
    loadCategoryAliases(sb, userId),
  ]);
  // A pre-012 database can still categorize without subcategories.
  const hasSubcategory = !isMissingColumnError(first.error, "subcategory");
  const { data, error } = hasSubcategory ? first : await read("raw_name, normalized_name, category");
  if (error) throw new Error(`Couldn't read your merchant rules: ${error.message}`);

  const rules = merchantRules(data as unknown as MerchantRule[] | null);
  const file = (raw: string | null | undefined, saved?: string | null): Filed => {
    const { merchant, category, subcategory } = fileMerchant(raw, rules, aliases, saved);
    return { merchant, category, ...(hasSubcategory ? { subcategory } : {}) };
  };
  return Object.assign(file, { hasRule: (raw: string | null | undefined) => !!findMerchantRule(raw, rules) });
}

/**
 * Names the Swiggy charges whose confirmed receipt is from Instamart, so the
 * groceries stop counting as food delivery. A category picked by hand stays.
 */
export async function nameInstamartCharges(
  sb: Sb, userId: string, orders: readonly ReceiptLink[], charges: readonly { id: string; merchant: string | null }[],
): Promise<number> {
  const swiggy = new Set(charges.filter((c) => c.merchant === SWIGGY).map((c) => c.id));
  const ids = [...new Set(orders.filter((o) => isInstamartReceipt(o) && swiggy.has(o.txn_id!)).map((o) => o.txn_id!))];
  if (ids.length === 0) return 0;

  const { merchant, ...filed } = (await loadMerchantFiler(sb, userId))("Instamart");
  for (let i = 0; i < ids.length; i += 100) {
    const some = ids.slice(i, i + 100);
    const unpicked = await sb.from("transactions").update(filed).eq("user_id", userId).in("id", some).not("category_manual", "is", true);
    if (unpicked.error) throw new Error(`Couldn't file Instamart charges: ${unpicked.error.message}`);
    const named = await sb.from("transactions").update({ merchant }).eq("user_id", userId).in("id", some);
    if (named.error) throw new Error(`Couldn't name Instamart charges: ${named.error.message}`);
  }
  return ids.length;
}
