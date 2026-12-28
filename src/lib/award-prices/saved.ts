// Reading the saved price book. Kept apart from refresh.ts so the Points screen
// can load prices without also downloading the look-up code and the Claude SDK.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { AwardPrice, PriceKind } from "./book";

export type Trigger = "monthly" | "button";
export type PriceRun = {
  kind: PriceKind; place: string; trigger: Trigger; started_at: string; finished_at: string | null;
  ok: boolean; found: number; summary: string; cost_usd: number;
};
export type SavedPrice = AwardPrice & {
  price_key: string; source_title: string; evidence: string; pending_points: number | null;
};
export type Place = { kind: PriceKind; place: string };

const DAY = 86400000;
export const REFRESH_DAYS = 30;
/** A run with no end after this long has died; it no longer blocks a new one. */
export const RUN_DIES_AFTER_MS = 6 * 60000;

export const isRunning = (r: PriceRun, now: number) => !r.finished_at && now - Date.parse(r.started_at) < RUN_DIES_AFTER_MS;

const PRICE_COLUMNS = "price_key,kind,place,style,program,title,detail,stops,points,cash,currency,moves,source_url,source_title,evidence,checked_on,previous_points,pending_points";
const RUN_COLUMNS = "kind,place,trigger,started_at,finished_at,ok,found,summary,cost_usd";
const PAGE = 1000;

export async function loadSavedPrices(sb: SupabaseClient, only?: Place & { uid: string }): Promise<SavedPrice[]> {
  const out: SavedPrice[] = [];
  for (let from = 0; ; from += PAGE) {
    let query = sb.from("award_prices").select(PRICE_COLUMNS).order("price_key").range(from, from + PAGE - 1);
    if (only) query = query.eq("user_id", only.uid).eq("kind", only.kind).eq("place", only.place);
    const { data, error } = await query;
    if (error) throw error;
    // Postgres numerics arrive as text.
    out.push(...(data ?? []).map((r) => ({ ...r, cash: r.cash == null ? null : Number(r.cash) }) as SavedPrice));
    if (!data || data.length < PAGE) return out;
  }
}

export async function loadRuns(sb: SupabaseClient, uid?: string, days = 120): Promise<PriceRun[]> {
  let query = sb.from("award_price_runs").select(RUN_COLUMNS)
    .gte("started_at", new Date(Date.now() - days * DAY).toISOString()).order("started_at", { ascending: false }).limit(PAGE);
  if (uid) query = query.eq("user_id", uid);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []).map((r) => ({ ...r, cost_usd: Number(r.cost_usd) }) as PriceRun);
}

/** The line at the bottom of Plan: is the monthly check really happening? */
export function pricesHealth(runs: PriceRun[], now: number): { ok: boolean; text: string } {
  const monthly = runs.filter((r) => r.trigger === "monthly" && r.finished_at);
  const good = monthly.find((r) => r.ok);
  if (!monthly.length) return { ok: false, text: "The monthly price check hasn’t run yet." };
  if (!good) return { ok: false, text: `The monthly price check is failing: ${monthly[0].summary}` };
  const days = Math.floor((now - Date.parse(good.started_at)) / DAY);
  if (days > REFRESH_DAYS + 7) return { ok: false, text: `The monthly price check last worked ${days} days ago.` };
  return { ok: true, text: "Prices that move are checked again every month." };
}
