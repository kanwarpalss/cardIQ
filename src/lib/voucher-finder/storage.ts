import type { SupabaseClient } from "@supabase/supabase-js";
import { emptyCatalogue, storefronts, type VoucherCatalogue } from "./catalog";

const BUCKET = "cardiq-voucher-catalogue";
const FILE = "catalogue.json";
const missing = (error: { message: string }) => /not found|does not exist/i.test(error.message);

export async function ensureCatalogueBucket(sb: SupabaseClient) {
  const bucket = await sb.storage.getBucket(BUCKET);
  if (bucket.data) {
    if (bucket.data.public) throw new Error("The voucher catalogue bucket must be private.");
    return;
  }
  if (bucket.error && !missing(bucket.error)) throw new Error(bucket.error.message);
  const created = await sb.storage.createBucket(BUCKET, { public: false, allowedMimeTypes: ["application/json"], fileSizeLimit: 2 * 1024 * 1024 });
  if (created.error) throw new Error(created.error.message);
}

export async function loadCatalogue(sb: SupabaseClient): Promise<VoucherCatalogue> {
  // Successive collector checkpoints replace the same object. Bypass the
  // storage edge cache so a later run cannot start from an older snapshot.
  const saved = await sb.storage.from(BUCKET).download(FILE, { cacheNonce: String(Date.now()) }, { cache: "no-store" });
  if (saved.error) {
    if (missing(saved.error)) return emptyCatalogue();
    throw new Error(saved.error.message);
  }
  const json = JSON.parse(await saved.data.text()) as VoucherCatalogue | null;
  if (json?.version !== 1 || !json.stores || storefronts.some(store => json.stores[store] && !Array.isArray(json.stores[store].rows))) {
    throw new Error("The saved voucher catalogue could not be read.");
  }
  return json;
}

export async function saveCatalogue(sb: SupabaseClient, catalogue: VoucherCatalogue) {
  const saved = await sb.storage.from(BUCKET).upload(FILE, JSON.stringify(catalogue), {
    upsert: true, contentType: "application/json", cacheControl: "0",
  });
  if (saved.error) throw new Error(saved.error.message);
}
