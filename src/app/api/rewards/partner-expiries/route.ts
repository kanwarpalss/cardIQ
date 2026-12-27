import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { rewardsAdminClient } from "@/lib/rewards/runtime";
import { loadRewardsState } from "@/lib/rewards/storage";
import { partnerExpiries } from "@/lib/transfer-partners/partner-holdings";

const headers = { "Cache-Control": "private, no-store" };

export async function GET() {
  const auth = await createClient();
  const { data: { user }, error } = await auth.auth.getUser();
  if (error || !user) return NextResponse.json({ error: "Sign in to view expiry statements." }, { status: 401, headers });
  try {
    const state = await loadRewardsState(rewardsAdminClient(), user.id);
    return NextResponse.json({ expiries: partnerExpiries(state.readings) }, { headers });
  } catch {
    return NextResponse.json({ error: "Couldn’t load expiry statements." }, { status: 503, headers });
  }
}
