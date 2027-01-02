import type { SupabaseClient } from "@supabase/supabase-js";
import { decrypt } from "../crypto";
import { GMAIL_CURSOR_KEYS, hasIncrementalCursors, isReauthRequired } from "./auto-sync";
import { pickMailSource } from "./mail-source";
import { claimRefresh, readRefreshJob, shouldRefresh } from "./refresh-jobs";
import { consumeSyncResponse, type SyncMessage } from "./stream-sync";
import { syncBank } from "./sync-bank";
import { syncOrders } from "./sync-orders";

async function cursorsReady(db: SupabaseClient, userId: string): Promise<boolean> {
  const { data, error } = await db.from("gmail_sync_state").select("sender,last_internal_date")
    .eq("user_id", userId).in("sender", GMAIL_CURSOR_KEYS);
  if (error) throw new Error("Could not read the Gmail cursors.");
  return hasIncrementalCursors(data);
}

/** The current Mini installation belongs to one account. A second account
 * needs an explicit worker configuration before automatic access is enabled. */
export async function refreshWorkerOwner(db: SupabaseClient): Promise<string | null> {
  const { data, error } = await db.from("user_settings").select("user_id").limit(2);
  if (error) throw new Error("Could not find the Gmail worker account.");
  if (data.length > 1) throw new Error("The Mini's Gmail worker needs an explicitly selected account.");
  const userId = data[0]?.user_id;
  return userId && await cursorsReady(db, userId) ? userId : null;
}

function anyCount(message: SyncMessage, fields: string[]) {
  return fields.some(field => Number(message[field]) > 0);
}

export async function refreshIfDue(db: SupabaseClient, userId: string): Promise<"idle" | "succeeded" | "failed"> {
  const job = await readRefreshJob(db, userId);
  if (!job || !shouldRefresh(job)) return "idle";
  const finish = await claimRefresh(db, userId, true);
  if (!finish) return "idle";

  let changed = false;
  let failure: string | null = null;
  const genericFailure = "Gmail refresh did not finish. Try Sync now to retry.";
  try {
    if (!await cursorsReady(db, userId)) throw new Error("The Gmail cursors need a manual import.");
    const { data: settings, error } = await db.from("user_settings")
      .select("gmail_user,gmail_app_password_encrypted,google_refresh_token_encrypted").eq("user_id", userId).single();
    if (error || !settings) throw new Error("Could not read Gmail settings.");
    const mailSource = pickMailSource({
      imapUser: settings.gmail_user,
      imapPass: settings.gmail_app_password_encrypted ? decrypt(settings.gmail_app_password_encrypted) : undefined,
      oauthRefreshToken: settings.google_refresh_token_encrypted ? decrypt(settings.google_refresh_token_encrypted) : undefined,
    });
    const options = { incrementalOnly: true, mailSource };
    try {
      const bank = await consumeSyncResponse(await syncBank(db, userId, options));
      changed = anyCount(bank, ["new_txns"]);
      const orders = await consumeSyncResponse(await syncOrders(db, userId, options));
      changed ||= anyCount(orders, ["matching_changes", "new_orders", "new_vouchers"]);
      if ([bank, orders].some(pass => Array.isArray(pass.errors) && pass.errors.length)) failure = genericFailure;
    } finally {
      await mailSource.close();
    }
  } catch (error) {
    failure = error instanceof Error && isReauthRequired(error.message)
      ? "Gmail needs reconnecting in Cards settings."
      : genericFailure;
  } finally {
    await finish({ error: failure, changed });
  }
  return failure ? "failed" : "succeeded";
}
