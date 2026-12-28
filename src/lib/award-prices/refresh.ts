// Keeps the price book current. One path for both triggers: the monthly job
// (scripts/refresh-prices.ts on the mini) and the "Check prices again" button.
// A failed check never touches a saved price, and every check leaves a run row.

import type Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { istDay } from "@/lib/rewards/dates";
import { priceKey, type AwardPrice } from "./book";
import type { FoundPrice } from "./evidence";
import { lookUpPrices, LookupError } from "./lookup";
import { placeName } from "./places";
import { loadSavedPrices, REFRESH_DAYS, type Place, type PriceRun, type SavedPrice, type Trigger } from "./saved";
import { SEED } from "./seed";

export { isRunning, loadRuns, loadSavedPrices, pricesHealth, REFRESH_DAYS } from "./saved";
export type { Place, PriceRun, SavedPrice, Trigger } from "./saved";

const DAY = 86400000;
/** Button presses in a day, so a stuck finger can't run up the bill. */
export const BUTTON_LIMIT = 15;

/** Checked every month even before anyone searches for them. */
export const WATCHED: Place[] = [
  ...["BLR>SIN", "BLR>BKK", "BLR>TYO", "BLR>DXB", "BLR>LON", "BLR>PAR", "BLR>MLE", "BLR>HAN", "BLR>DEL", "BLR>NYC"].map((place): Place => ({ kind: "flight", place })),
  ...["SIN", "BKK", "TYO", "DXB", "LON", "PAR", "MLE", "HAN", "DPS", "GOI"].map((place): Place => ({ kind: "hotel", place })),
];
/** Ceiling on places kept fresh, so old one-off searches can't pile up cost. */
export const MOST_PLACES = 40;

const id = (p: Place) => `${p.kind}|${p.place}`;

/** Which places the monthly job should check now, most overdue first. A failed
 *  check is retried the next day, then weekly after three failures in a row. */
export function placesDue(runs: PriceRun[], now: number): Place[] {
  const byPlace = new Map<string, PriceRun[]>();
  for (const r of [...runs].sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))) {
    byPlace.set(id(r), [...(byPlace.get(id(r)) ?? []), r]);
  }
  const asked = [...byPlace.values()].map((list) => list[0]).filter((r) => !WATCHED.some((w) => id(w) === id(r)));
  const places: Place[] = [...WATCHED, ...asked.map(({ kind, place }) => ({ kind, place }))].slice(0, MOST_PLACES);
  return places.map((place) => {
    const list = byPlace.get(id(place)) ?? [];
    const good = list.find((r) => r.ok);
    const fails = good ? list.indexOf(good) : list.length;
    const last = list[0] ? Date.parse(list[0].started_at) : -Infinity;
    const wait = fails === 0 ? REFRESH_DAYS : fails < 3 ? 1 : 7;
    // An hour's grace, so a daily job doesn't slip a day each time it runs.
    return { place, last, due: now - last >= wait * DAY - 3600000, since: good ? Date.parse(good.started_at) : -Infinity };
  }).filter((x) => x.due).sort((a, b) => (a.since === b.since ? 0 : a.since - b.since)).map((x) => x.place);
}

export type Save = { rows: Omit<SavedPrice, "id">[]; held: string[]; changed: number };

/** What to write for one check. A price more than three times off the last one
 *  is held back until a second check agrees, since a misread page looks just
 *  like that. The cost: a real jump that size shows up one check late. */
export function planSave(found: FoundPrice[], saved: SavedPrice[], seed: AwardPrice[] = SEED): Save {
  const nameFor = (p: AwardPrice) => (p.kind === "hotel" ? placeName(p.place) : "");
  const before = new Map<string, AwardPrice & { pending_points?: number | null }>();
  for (const p of [...seed, ...saved]) {
    const key = priceKey(p, nameFor(p));
    const old = before.get(key);
    if (!old || p.checked_on >= old.checked_on) before.set(key, p);
  }
  const rows: Save["rows"] = [];
  const held: string[] = [];
  let changed = 0;
  for (const p of found) {
    const key = priceKey(p, nameFor(p));
    const old = before.get(key);
    const jump = old ? Math.max(p.points / old.points, old.points / p.points) : 1;
    const pending = old?.pending_points;
    const agreed = pending != null && Math.max(p.points / pending, pending / p.points) <= 1.15;
    if (old && jump > 3 && !agreed) {
      held.push(`${p.title}: ${old.points} to ${p.points}`);
      rows.push({ ...asSaved(old, key), pending_points: p.points });
      continue;
    }
    if (old && old.points !== p.points) changed++;
    rows.push({ ...p, price_key: key, pending_points: null, previous_points: old && old.points !== p.points ? old.points : old?.previous_points ?? null });
  }
  return { rows, held, changed };
}

function asSaved(p: AwardPrice, key: string): Omit<SavedPrice, "id"> {
  const s = p as Partial<SavedPrice>;
  return {
    kind: p.kind, place: p.place, style: p.style, program: p.program, title: p.title, detail: p.detail, stops: p.stops,
    points: p.points, cash: p.cash, currency: p.currency, moves: p.moves, source_url: p.source_url, checked_on: p.checked_on,
    previous_points: p.previous_points ?? null, price_key: key, source_title: s.source_title ?? "", evidence: s.evidence ?? "",
    pending_points: s.pending_points ?? null,
  };
}

export type Refreshed = { ok: boolean; found: number; summary: string; costUsd: number; rejected: string[] };

/** Checks one place and saves what holds up. Never throws for a failed
 *  look-up: the run row and the returned summary say what happened. */
export async function refreshPlace(
  sb: SupabaseClient, client: Anthropic, uid: string, place: Place, trigger: Trigger, opts: { signal?: AbortSignal } = {},
): Promise<Refreshed> {
  const { data: run, error: startError } = await sb.from("award_price_runs")
    .insert({ user_id: uid, ...place, trigger }).select("id").single();
  if (startError) throw startError;

  const finish = async (r: Refreshed): Promise<Refreshed> => {
    const { error } = await sb.from("award_price_runs").update({
      finished_at: new Date().toISOString(), ok: r.ok, found: r.found, summary: r.summary.slice(0, 500), cost_usd: r.costUsd,
    }).eq("id", run.id);
    if (error) throw error;
    return r;
  };

  let costUsd = 0;
  try {
    const result = await lookUpPrices(client, { ...place, today: istDay(new Date()) }, { signal: opts.signal });
    costUsd = result.costUsd;
    const { rows, held, changed } = planSave(result.prices, await loadSavedPrices(sb, { ...place, uid }));
    if (rows.length) {
      const { error } = await sb.from("award_prices").upsert(
        rows.map((r) => ({ ...r, user_id: uid, updated_at: new Date().toISOString() })), { onConflict: "user_id,price_key" });
      if (error) throw error;
    }
    const found = result.prices.length - held.length;
    // Reading pages and confirming nothing on them is a failure to report, not
    // an answer: "no prices" is only believable when nothing was claimed.
    const ok = found > 0 || (result.rejected.length === 0 && held.length === 0);
    const summary = [
      found ? `${found} price${found === 1 ? "" : "s"} confirmed${changed ? `, ${changed} changed` : ""}` : "No published prices found",
      result.rejected.length ? `${result.rejected.length} dropped because the page didn't back them up` : "",
      held.length ? `held back until a second check agrees: ${held.join("; ")}` : "",
    ].filter(Boolean).join(". ");
    return await finish({ ok, found, summary, costUsd, rejected: result.rejected });
  } catch (e) {
    if (e instanceof LookupError) costUsd = e.costUsd;
    return finish({ ok: false, found: 0, summary: failureText(e), costUsd, rejected: [] });
  }
}

/** What went wrong, in words KP can act on. */
export function failureText(e: unknown): string {
  const status = (e as { status?: number })?.status;
  const message = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e);
  if (status === 401 || status === 403) return "Your Anthropic key was refused. Check it in Cards, Settings.";
  if (/credit balance/i.test(message)) return "Your Anthropic account is out of credit.";
  if (status === 400 && /web.?(search|fetch)/i.test(message)) return "Web search is switched off for your Anthropic account.";
  if (status === 429 || status === 529) return "Claude is busy right now. Try again in a few minutes.";
  if (/abort|timed? ?out/i.test(message)) return "The check took too long and was stopped.";
  return `The check failed: ${message.slice(0, 200)}`;
}
