import type { SupabaseClient } from "@supabase/supabase-js";
import { emptyRewardsState, type RewardsState, type RewardsReport } from "./types";

export const REWARDS_BUCKET = "cardiq-rewards";
const pathFor = (uid: string, file = "state.json") => {
  if (!/^[a-f0-9-]{36}$/i.test(uid)) throw new Error("Invalid rewards owner");
  return `${uid}/${file}`;
};

// ── Small private JSON files beside the rewards state, one per owner and name ──
type Owned = { version: 1; user_id: string };

/** The saved file, or null if there has never been one. Anything else that goes wrong throws, so it can't read as empty. */
export async function loadPrivate<T>(sb: SupabaseClient, uid: string, file: string): Promise<(T & Owned) | null> {
  const { data, error } = await sb.storage.from(REWARDS_BUCKET).download(pathFor(uid, file));
  if (error) {
    const listed = await sb.storage.from(REWARDS_BUCKET).list(uid, { search: file });
    if (listed.error || listed.data.some((f) => f.name === file)) throw new Error(`${file}: ${listed.error?.message ?? (error.message || "couldn't be read")}`);
    return null;
  }
  const saved = JSON.parse(await data.text()) as (T & Owned) | null;
  if (saved?.version !== 1 || saved.user_id !== uid) throw new Error(`${file} is damaged or belongs to another account`);
  return saved;
}

export async function savePrivate(sb: SupabaseClient, uid: string, file: string, body: object): Promise<void> {
  const { error } = await sb.storage.from(REWARDS_BUCKET).upload(pathFor(uid, file), JSON.stringify({ ...body, version: 1, user_id: uid }), {
    contentType: "application/json", upsert: true, cacheControl: "0",
  });
  if (error) throw new Error(`${file}: ${error.message}`);
}

export async function forgetPrivate(sb: SupabaseClient, uid: string, file: string): Promise<void> {
  const { error } = await sb.storage.from(REWARDS_BUCKET).remove([pathFor(uid, file)]);
  if (error) throw new Error(`${file}: ${error.message}`);
}

export function decodeRewardsState(raw: string, uid: string): RewardsState {
  const s = JSON.parse(raw) as RewardsState;
  if (!s || s.version !== 1 || s.user_id !== uid || !s.processed || Array.isArray(s.processed) ||
      !Array.isArray(s.readings) || !Array.isArray(s.rules) || !Array.isArray(s.axis_links) ||
      !Array.isArray(s.errors) || !Array.isArray(s.alerts) || !Array.isArray(s.notices) || !Array.isArray(s.coverage) ||
      !Number.isSafeInteger(s.pending) || s.pending < 0) throw new Error("Rewards audit is invalid or belongs to another account");
  if (s.readings.some((r) => !r || typeof r.program !== "string" || typeof r.as_of !== "string" ||
      !r.source || typeof r.source.id !== "string" || !Number.isFinite(Date.parse(r.source.at))) ||
      s.rules.some((r) => !r || typeof r.key !== "string" || typeof r.url !== "string") ||
      s.errors.some((e) => typeof e !== "string")) throw new Error("Rewards audit contains malformed evidence");
  return s;
}

export async function ensureRewardsBucket(sb: SupabaseClient): Promise<void> {
  const { data, error } = await sb.storage.getBucket(REWARDS_BUCKET);
  if (data) {
    if (data.public) throw new Error("Rewards bucket must be private");
    return;
  }
  if (error && !/not found|does not exist/i.test(error.message)) throw new Error(`Rewards bucket: ${error.message}`);
  const created = await sb.storage.createBucket(REWARDS_BUCKET, {
    public: false, allowedMimeTypes: ["application/json"], fileSizeLimit: 10 * 1024 * 1024,
  });
  if (created.error) throw new Error(`Rewards bucket creation: ${created.error.message}`);
}

export async function loadRewardsState(sb: SupabaseClient, uid: string): Promise<RewardsState> {
  const bucket = await sb.storage.getBucket(REWARDS_BUCKET);
  if (bucket.error) {
    if (/not found|does not exist/i.test(bucket.error.message)) return emptyRewardsState(uid);
    throw new Error(`Rewards bucket access: ${bucket.error.message}`);
  }
  if (bucket.data.public) throw new Error("Rewards bucket must be private");
  const { data, error } = await sb.storage.from(REWARDS_BUCKET).download(pathFor(uid));
  if (error) {
    if (/not found|does not exist/i.test(error.message)) return emptyRewardsState(uid);
    throw new Error(`Rewards audit download: ${error.message}`);
  }
  return decodeRewardsState(await data.text(), uid);
}

export async function saveRewardsState(sb: SupabaseClient, state: RewardsState): Promise<void> {
  const { error } = await sb.storage.from(REWARDS_BUCKET).upload(pathFor(state.user_id), JSON.stringify(state), {
    contentType: "application/json", upsert: true, cacheControl: "0",
  });
  if (error) throw new Error(`Rewards audit upload: ${error.message}`);
}

/** Explicit allowlist: clients never receive processed message IDs or account matching keys. */
export function rewardsReport(s: RewardsState): RewardsReport {
  return { started_at: s.started_at, finished_at: s.finished_at, last_success_at: s.last_success_at,
    errors: s.errors, pending: s.pending, rules: s.rules, alerts: s.alerts, coverage: s.coverage, summary: s.summary };
}
