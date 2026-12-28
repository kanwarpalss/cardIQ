import { NextResponse } from "next/server";
import { mailboxOf, withMailbox } from "@/lib/gmail/mailbox";
import { checkRewardEmail } from "@/lib/rewards/check-email";
import { rewardsAdminClient } from "@/lib/rewards/runtime";
import { loadRewardsState } from "@/lib/rewards/storage";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 60;

const respond = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

/** Reads recent airline, hotel and card points emails now, instead of at the next daily check. */
export async function POST() {
  const sb = await createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return respond({ error: "Sign in to check your email." }, 401);
  try {
    const box = await mailboxOf(sb, user.id);
    if (!box) return respond({ error: "Connect Gmail in Cards, Settings first." }, 409);
    // The daily job's record sits in a private bucket only the server can read.
    const state = await loadRewardsState(rewardsAdminClient(), user.id);
    return respond(await withMailbox(box.open(), 50_000, (source) => checkRewardEmail(sb, source, state)));
  } catch (e) {
    console.error("[check email]", e instanceof Error ? e.message : e);
    return respond({ error: "Couldn’t read your email. Your saved balances are unchanged." }, 503);
  }
}
