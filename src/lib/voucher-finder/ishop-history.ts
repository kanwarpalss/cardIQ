import type { SupabaseClient } from "@supabase/supabase-js";
import { allRows } from "../paginate";
import { voucherIssuer } from "../voucher-match";
import { withoutRepeats, type RepeatableVoucher } from "../voucher-repeats";
import { STOREFRONTS, type StoreCatalogue, type VoucherListing } from "./catalog";
import { iciciName } from "./sources";

type Receipt = RepeatableVoucher & { brand: string; raw_subject: string | null };

export async function loadIshopHistory(sb: SupabaseClient, userId: string): Promise<VoucherListing[]> {
  const receipts = await allRows<Receipt>(count => sb.from("vouchers")
    .select("id,code,brand,brand_key,face_value,purchased_at,raw_subject", count)
    .eq("user_id", userId).ilike("raw_subject", "%ishop%").order("id"));
  const rows = new Map<string, VoucherListing>();
  for (const receipt of withoutRepeats(receipts)) {
    if (voucherIssuer(receipt) !== "ishop" || !Number.isFinite(Date.parse(receipt.purchased_at))) continue;
    const [id, name] = iciciName(receipt.brand.trim());
    if (!id || (rows.get(id)?.previouslyBoughtAt ?? "") >= receipt.purchased_at) continue;
    // Only the voucher name and date leave the server. History never proves stock.
    rows.set(id, { id, name, store: "ishop", evidence: "purchase history", url: STOREFRONTS.ishop.url,
      previouslyBoughtAt: receipt.purchased_at });
  }
  return [...rows.values()];
}

export function withIshopHistory(catalogue: StoreCatalogue | undefined, history: VoucherListing[]): StoreCatalogue {
  const rows = new Map(catalogue?.rows.map(row => [row.id, row]));
  const full = catalogue?.rows.some(row => row.evidence === "catalogue");
  for (const receipt of history) {
    const listed = rows.get(receipt.id);
    rows.set(receipt.id, listed ? { ...listed, previouslyBoughtAt: receipt.previouslyBoughtAt } : full ? { ...receipt, unlisted: true } : receipt);
  }
  return { ...catalogue, rows: [...rows.values()] };
}
