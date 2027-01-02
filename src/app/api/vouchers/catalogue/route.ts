import { createClient as createStorageClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireSupabaseUrl } from "@/lib/supabase/health";
import { loadCatalogue } from "@/lib/voucher-finder/storage";
import { loadIshopHistory, withIshopHistory } from "@/lib/voucher-finder/ishop-history";

const respond = (body: unknown, status = 200) => NextResponse.json(body, {
  status, headers: { "Cache-Control": "private, no-store" },
});

export async function GET() {
  try {
    const sb = await createClient();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return respond({ error: "Sign in to search for vouchers." }, 401);
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!key) throw new Error("Missing server-side storage configuration");
    const [catalogue, history] = await Promise.all([
      loadCatalogue(createStorageClient(requireSupabaseUrl(), key)),
      loadIshopHistory(sb, user.id).catch(error => {
        console.error("iShop voucher history could not be loaded", error);
        return null;
      }),
    ]);
    catalogue.stores.ishop = history ? withIshopHistory(catalogue.stores.ishop, history)
      : { rows: [], ...catalogue.stores.ishop, historyUnavailable: true };
    return respond(catalogue);
  } catch (error) {
    console.error("Voucher catalogue could not be loaded", error);
    return respond({ error: "Couldn’t load the saved voucher catalogue." }, 503);
  }
}
