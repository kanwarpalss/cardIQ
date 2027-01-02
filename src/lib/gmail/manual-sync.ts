import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "../supabase/server";
import { claimRefresh, gmailAdminClient, readRefreshJob } from "./refresh-jobs";
import type { SyncPassOptions } from "./sync-pass";

type SyncPass = (db: SupabaseClient, userId: string, options: SyncPassOptions) => Promise<Response>;

/** Interactive history imports use the same mailbox lease as the Mini. */
export function manualSyncRoute(run: SyncPass) {
  return async (request: Request) => {
    const db = await createClient();
    const { data: { user } } = await db.auth.getUser();
    if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });

    const body = await request.json().catch(() => ({}));
    const lookbackDays = typeof body?.lookback_days === "number" ? body.lookback_days : undefined;
    let finish: Awaited<ReturnType<typeof claimRefresh>> = null;
    try {
      if (await readRefreshJob(db, user.id)) {
        finish = await claimRefresh(gmailAdminClient(), user.id, false);
        if (!finish) return Response.json({ error: "Gmail is already syncing. Try again when it finishes." }, { status: 409 });
      }
    } catch {
      return Response.json({ error: "Could not check whether Gmail is already syncing. Please retry." }, { status: 503 });
    }

    const onFinished = async () => {
      try {
        await finish?.();
      } catch {
        console.error("[gmail/refresh] Could not release the interactive sync lease.");
      }
    };
    try {
      const response = await run(db, user.id, { lookbackDays, onFinished });
      if (!response.ok) await onFinished();
      return response;
    } catch (error) {
      await onFinished();
      throw error;
    }
  };
}
