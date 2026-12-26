import type { SupabaseClient } from "@supabase/supabase-js";
import { isMissingColumnError, isMissingTableError } from "@/lib/supabase/errors";
import type { RewardAlert } from "./types";

const voucherAlert = /^(voucher|certificate):([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})(?::|$)/i;

/** Current wallet choices take effect even when the rewards snapshot is older. */
export async function alertsAfterWalletDecisions(
  sb: SupabaseClient, ownerId: string, alerts: RewardAlert[],
): Promise<RewardAlert[]> {
  const matches = alerts.map(alert => voucherAlert.exec(alert.id));
  const getIds = (kind: string) => [...new Set(matches.flatMap(match => match?.[1] === kind ? [match[2]] : []))];
  const voucherIds = getIds("voucher");
  const savedIds = getIds("certificate");
  const [purchased, saved] = await Promise.all([
    voucherIds.length
      ? sb.from("vouchers").select("id").eq("user_id", ownerId).eq("wallet_status", "used").in("id", voucherIds)
      : null,
    savedIds.length
      ? sb.from("perk_vouchers").select("id").eq("user_id", ownerId).in("status", ["used", "archived"]).in("id", savedIds)
      : null,
  ]);
  if (purchased?.error && !isMissingColumnError(purchased.error, "wallet_status")) throw purchased.error;
  if (saved?.error && !isMissingTableError(saved.error)) throw saved.error;
  const hiddenPurchased = new Set((purchased?.data ?? []).map(row => row.id));
  const hiddenSaved = new Set((saved?.data ?? []).map(row => row.id));
  return alerts.filter((_, index) => {
    const match = matches[index];
    return !match || !(match[1] === "voucher" ? hiddenPurchased : hiddenSaved).has(match[2]);
  });
}
