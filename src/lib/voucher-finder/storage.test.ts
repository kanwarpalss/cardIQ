import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { loadCatalogue } from "./storage";

it("bypasses both storage edge and framework caches when reading a replaceable catalogue", async () => {
  const download = vi.fn(async (_file: string, options?: { cacheNonce?: string }, fetch?: { cache?: string }) => {
    const fresh = options?.cacheNonce && fetch?.cache === "no-store";
    return { error: null, data: new Blob([JSON.stringify({ version: 1, stores: { woohoo: { checkedAt: fresh ? "fresh" : "old", rows: [] } } })]) };
  });
  const sb = { storage: { from: () => ({ download }) } } as unknown as SupabaseClient;
  expect((await loadCatalogue(sb)).stores.woohoo?.checkedAt).toBe("fresh");
});
