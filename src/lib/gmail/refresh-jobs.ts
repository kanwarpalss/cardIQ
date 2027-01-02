import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isMissingTableError } from "../supabase/errors";
import { FAILURE_BACKOFF_MINUTES, STALE_AFTER_MINUTES, type GmailRefreshStatus } from "./auto-sync";

const TABLE = "gmail_refresh_jobs";
const JOB_FIELDS = "requested_at,started_at,finished_at,last_success_at,last_change_at,error_message,lease_until";
// The explicit history import can take more than 30 minutes. While a process
// is alive it renews the lease. A dead owner's lease expires without a reset.
const LEASE_MS = 60 * 60_000;
const RENEW_MS = 60_000;

export type RefreshJob = {
  requested_at: string | null;
  started_at: string | null;
  finished_at: string | null;
  last_success_at: string | null;
  last_change_at: string | null;
  error_message: string | null;
  lease_until: string | null;
};

export function gmailAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("The Mini’s Gmail worker configuration is incomplete.");
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(30_000) }) },
  });
}

export async function readRefreshJob(db: SupabaseClient, userId: string): Promise<RefreshJob | null> {
  const { data, error } = await db.from(TABLE).select(JOB_FIELDS).eq("user_id", userId).maybeSingle();
  if (isMissingTableError(error)) return null;
  if (error) throw new Error(`Could not read Gmail refresh state (${error.code}).`);
  return data;
}

function active(job: RefreshJob, now: Date) {
  return job.lease_until !== null && Date.parse(job.lease_until) > now.getTime();
}

export function describeRefreshJob(job: RefreshJob, now = new Date()): GmailRefreshStatus {
  const phase = active(job, now) ? "running" : job.requested_at ? "queued" : job.error_message ? "failed" : "idle";
  return { phase, lastSuccessAt: job.last_success_at, lastChangeAt: job.last_change_at, error: phase === "failed" ? job.error_message : null };
}

export function shouldRefresh(job: RefreshJob, now = new Date()): boolean {
  if (active(job, now)) return false;
  if (job.requested_at) return true;
  const recent = job.error_message ? job.finished_at : job.last_success_at;
  const delay = job.error_message ? FAILURE_BACKOFF_MINUTES : STALE_AFTER_MINUTES;
  return !recent || now.getTime() - Date.parse(recent) >= delay * 60_000;
}

export async function registerRefreshWorker(db: SupabaseClient, userId: string): Promise<void> {
  const { error } = await db.from(TABLE).upsert({ user_id: userId }, { onConflict: "user_id", ignoreDuplicates: true });
  if (error) throw new Error(`Could not register the Gmail worker (${error.code}).`);
}

export async function requestRefresh(db: SupabaseClient, userId: string): Promise<boolean> {
  const job = await readRefreshJob(db, userId);
  if (!job) return false;
  const now = new Date().toISOString();
  const { error } = await db.from(TABLE).update({ requested_at: now }).eq("user_id", userId)
    .is("requested_at", null).or(`lease_until.is.null,lease_until.lte.${now}`);
  if (error) throw new Error(`Could not queue the Gmail refresh (${error.code}).`);
  return true;
}

type RefreshResult = { error: string | null; changed: boolean };

/** The conditional update is also the lock for explicit sync and backfill. */
export async function claimRefresh(db: SupabaseClient, userId: string, worker: boolean) {
  const now = new Date();
  const started = now.toISOString();
  const token = randomUUID();
  const expires = () => new Date(Date.now() + LEASE_MS).toISOString();
  const { data, error } = await db.from(TABLE)
    .update({ lease_token: token, lease_until: expires(), ...(worker ? { started_at: started } : {}) })
    .eq("user_id", userId).or(`lease_until.is.null,lease_until.lte.${started}`).select("lease_token").maybeSingle();
  if (error) throw new Error(`Could not start the Gmail refresh (${error.code}).`);
  if (!data) return null;

  const heartbeat = setInterval(() => {
    void (async () => {
      try {
        const { error } = await db.from(TABLE).update({ lease_until: expires() }).eq("user_id", userId).eq("lease_token", token);
        if (error) throw error;
      } catch {
        console.error("[gmail/refresh] Could not renew the Gmail refresh lease.");
      }
    })();
  }, RENEW_MS);
  heartbeat.unref();

  return async (result?: RefreshResult) => {
    clearInterval(heartbeat);
    const finished = new Date().toISOString();
    const { error } = await db.from(TABLE).update({
      lease_token: null, lease_until: null,
      ...(result ? { requested_at: null, finished_at: finished, error_message: result.error,
        ...(!result.error ? { last_success_at: finished } : {}),
        ...(result.changed ? { last_change_at: finished } : {}) } : {}),
    }).eq("user_id", userId).eq("lease_token", token);
    if (error) throw new Error(`Could not save Gmail refresh status (${error.code}).`);
  };
}
