import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { rewardsAdminClient } from "@/lib/rewards/runtime";
import { loadRewardsState, rewardsReport } from "@/lib/rewards/storage";
import { rewardsHealth } from "@/lib/rewards/plan";

export async function GET() {
  const auth = await createClient();
  const { data: { user }, error } = await auth.auth.getUser();
  if (error || !user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    // The caller cannot supply an owner ID. The private bucket has no public/read policies.
    const state = await loadRewardsState(rewardsAdminClient(), user.id);
    return NextResponse.json({ report: rewardsReport(state), health: rewardsHealth(state, new Date()) },
      { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "Rewards status is unavailable. The last check cannot be assumed current." },
      { status: 503, headers: { "Cache-Control": "private, no-store" } });
  }
}
