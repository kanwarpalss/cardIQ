import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { rewardsAdminClient } from "@/lib/rewards/runtime";
import { loadRewardsState, rewardsReport } from "@/lib/rewards/storage";
import { rewardsHealth } from "@/lib/rewards/plan";
import { rewardNotices, type NoticeDecision } from "@/lib/rewards/alert-decisions";
import { isMissingTableError } from "@/lib/supabase/errors";
import { alertsAfterWalletDecisions } from "@/lib/rewards/wallet-alerts";

const headers = { "Cache-Control": "private, no-store" };

export async function GET() {
  const auth = await createClient();
  const { data: { user }, error } = await auth.auth.getUser();
  if (error || !user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    // The caller cannot supply an owner ID. The private bucket has no public/read policies.
    const state = await loadRewardsState(rewardsAdminClient(), user.id);
    const report = rewardsReport(state);
    report.alerts = await alertsAfterWalletDecisions(auth, user.id, report.alerts);
    const health = rewardsHealth(state, new Date());
    const notices = rewardNotices(report, health);
    const decisions = new Map<string, NoticeDecision>();
    let decisionsAvailable = true;
    for (let i = 0; i < notices.length; i += 75) {
      const { data, error: readError } = await auth.from("notification_decisions").select("notice_key, decision")
        .eq("user_id", user.id).in("notice_key", notices.slice(i, i + 75).map(row => row.key));
      if (isMissingTableError(readError)) { decisionsAvailable = false; break; }
      if (readError) throw readError;
      for (const row of data ?? []) decisions.set(row.notice_key, row.decision);
    }
    return NextResponse.json({
      report, health, decisionsAvailable,
      notices: notices.map(row => ({ ...row, decision: decisions.get(row.key) ?? null })),
    }, { headers });
  } catch {
    return NextResponse.json({ error: "Rewards status is unavailable. The last check cannot be assumed current." },
      { status: 503, headers });
  }
}

export async function PATCH(req: Request) {
  const auth = await createClient();
  const { data: { user }, error } = await auth.auth.getUser();
  if (error || !user) return NextResponse.json({ error: "Sign in to manage alerts." }, { status: 401, headers });
  const body = await req.json().catch(() => null);
  const key = body?.key;
  const decision = body?.decision;
  if (typeof key !== "string" || !/^[a-f0-9]{64}$/.test(key) ||
      (decision !== "dismissed" && decision !== "resolved" && decision !== null)) {
    return NextResponse.json({ error: "Choose a valid alert action." }, { status: 400, headers });
  }
  const result = decision === null
    ? await auth.from("notification_decisions").delete().eq("user_id", user.id).eq("notice_key", key)
    : await auth.from("notification_decisions").upsert(
      { user_id: user.id, notice_key: key, decision }, { onConflict: "user_id,notice_key" },
    );
  if (result.error) return NextResponse.json({ error: "Couldn't save the alert. Please retry." }, { status: 503, headers });
  return NextResponse.json({ ok: true }, { headers });
}
