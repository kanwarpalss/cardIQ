import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { loadMerchantFiler } from "@/lib/merchant-filer";
import { isInstamartReceipt, SWIGGY, type ReceiptLink } from "@/lib/merchant-file";
import { tryAllParsers } from "@/lib/parsers/registry";
import { fetchAllPaginated } from "@/lib/paginate";
import { isMissingColumnError } from "@/lib/supabase/errors";

// Re-process all stored transactions:
//   1. Re-parse from raw_subject + raw_body (in case parser improved)
//   2. Name and file it with loadMerchantFiler(): the user's own rules, then
//      the latest built-in ones, then their category renames/deletes
//   3. Call a Swiggy charge Instamart where its confirmed receipt says so
//
// A transaction whose category the user picked by hand (category_manual,
// migration 025) keeps that category — only its merchant name is refreshed.
// That is what makes "leave these ones out" in the review popup stick.
//
// Does not re-fetch from Gmail — operates entirely on stored raw_body.

type Row = {
  id: string; raw_subject: string | null; raw_body: string | null; merchant: string | null;
  category: string | null; subcategory?: string | null; category_manual?: boolean | null;
};

export async function POST() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const fileMerchant = await loadMerchantFiler(supabase, user.id);
  // Left out on a pre-012 database, so these updates stay category-only there.
  const hasSubcategory = "subcategory" in fileMerchant(null);

  const receipts = await fetchAllPaginated<ReceiptLink>(async (from, size) =>
    supabase.from("orders").select("merchant_name, txn_id, duplicate_of, review_status", from === 0 ? { count: "exact" } : undefined)
      .eq("user_id", user.id).ilike("merchant_name", "%instamart%").order("id").range(from, from + size - 1));
  if (receipts.error) return NextResponse.json({ error: receipts.error.message }, { status: 500 });
  const groceries = new Set(receipts.rows.filter(isInstamartReceipt).map((o) => o.txn_id));

  const PAGE = 500;
  let from = 0;
  let updated = 0;
  let total = 0;
  let keptManual = 0;
  let hasManual = true;

  while (true) {
    const cols = ["id, raw_subject, raw_body, merchant, category", hasSubcategory ? "subcategory" : null, hasManual ? "category_manual" : null]
      .filter(Boolean).join(", ");
    const { data: txns, error } = await supabase
      .from("transactions")
      .select(cols)
      .eq("user_id", user.id)
      .order("id")
      .range(from, from + PAGE - 1);

    if (error && hasManual && isMissingColumnError(error, "category_manual")) {
      hasManual = false; // migration 025 not run: nothing is marked manual yet
      continue;
    }
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    if (!txns || txns.length === 0) break;
    total += txns.length;

    // Dynamic column set defeats supabase-js's literal-string type parser —
    // cast through unknown to the real row shape.
    for (const t of txns as unknown as Row[]) {
      const reparsed = tryAllParsers(t.raw_subject || "", t.raw_body || "", "");
      const rawMerchant = reparsed?.merchant_raw ?? null;

      const named = fileMerchant(rawMerchant, t.merchant);
      const filed = named.merchant === SWIGGY && groceries.has(t.id) ? fileMerchant("Instamart") : named;
      const newMerchant = filed.merchant ?? t.merchant;

      const manual = t.category_manual === true;
      const resolved = manual
        ? { category: t.category, subcategory: t.subcategory ?? null }
        : { category: filed.category, subcategory: filed.subcategory ?? null };
      if (manual) keptManual++;

      const subChanged = hasSubcategory && resolved.subcategory !== (t.subcategory ?? null);
      if (newMerchant !== t.merchant || resolved.category !== t.category || subChanged) {
        const { error: updErr } = await supabase
          .from("transactions")
          .update({
            merchant: newMerchant,
            category: resolved.category,
            ...(hasSubcategory ? { subcategory: resolved.subcategory } : {}),
          })
          .eq("id", t.id);
        if (updErr) return NextResponse.json({ error: `Stopped after ${updated} updates: ${updErr.message}` }, { status: 500 });
        updated++;
      }
    }

    if (txns.length < PAGE) break;
    from += PAGE;
  }

  return NextResponse.json({ total, updated, kept_manual: keptManual });
}
