import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { loadVoucherLimits, VoucherLimitsError } from "@/lib/voucher-limits/load";

// GET /api/vouchers/limits: what the "Can I buy more?" view counts. Read-only.

const respond = (body: unknown, status = 200) => NextResponse.json(body, {
  status, headers: { "Cache-Control": "private, no-store" },
});

export async function GET() {
  const sb = await createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return respond({ error: "Sign in to see your voucher limits." }, 401);
  try {
    return respond(await loadVoucherLimits(sb, user.id));
  } catch (e) {
    if (!(e instanceof VoucherLimitsError)) console.error("Voucher limits failed", e);
    return respond({ error: e instanceof VoucherLimitsError ? e.message : "Couldn’t work out your voucher limits. Please retry." }, 503);
  }
}
