import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { voucherListing } from "./catalog";
import { loadIshopHistory, withIshopHistory } from "./ishop-history";

it("scopes history to its owner, dedupes reissued emails, and keeps only variant and purchase date", async () => {
  const row = (id: string, brand: string, code: string, purchased_at: string, raw_subject = "Your iShop voucher") => ({
    id, brand, brand_key: "amazon", purchased_at, code, face_value: 500, raw_subject,
  });
  const rows = [
    row("a", "Amazon Pay", "MADEUPPAY", "2026-12-01T10:00:00.000Z"),
    row("b", "Amazon Pay", "MADEUPPAY", "2026-12-20T10:00:00.000Z"),
    row("c", "Amazon Shopping", "MADEUPSHOP", "2026-12-13T10:00:00.000Z"),
    row("d", "Amazon Fresh", "MADEUPNOTISHOP", "2026-12-14T10:00:00.000Z", "Your other voucher"),
  ];
  const eq = vi.fn(), ilike = vi.fn();
  const query = { eq, ilike, select: () => query, order: () => query,
    range: async () => ({ data: rows, count: rows.length, error: null }) };
  eq.mockReturnValue(query);
  ilike.mockReturnValue(query);
  const history = await loadIshopHistory({ from: () => query } as unknown as SupabaseClient, "synthetic-user");
  expect(eq).toHaveBeenCalledWith("user_id", "synthetic-user");
  expect(ilike).toHaveBeenCalledWith("raw_subject", "%ishop%");
  expect(history).toMatchObject([
    { id: "amazon-pay", evidence: "purchase history", previouslyBoughtAt: "2026-12-01T10:00:00.000Z" },
    { id: "amazon-shopping", evidence: "purchase history", previouslyBoughtAt: "2026-12-13T10:00:00.000Z" },
  ]);
  expect(JSON.stringify(history)).not.toMatch(/MADEUP|face_value|raw_subject/);
  const bank = { ...voucherListing("ishop", "amazon-pay", "Amazon Pay", "bank terms"), details: { fee: "2.5%" } };
  expect(withIshopHistory({ rows: [bank] }, history).rows).toMatchObject([
    { id: "amazon-pay", evidence: "bank terms", details: { fee: "2.5%" }, previouslyBoughtAt: history[0].previouslyBoughtAt },
    { id: "amazon-shopping", evidence: "purchase history" },
  ]);
});
