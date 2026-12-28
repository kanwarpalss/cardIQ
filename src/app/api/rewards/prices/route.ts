import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { cityFor, placeName, routeKey } from "@/lib/award-prices/places";
import { BUTTON_LIMIT, isRunning, loadRuns, refreshPlace, type Place } from "@/lib/award-prices/refresh";
import { decrypt } from "@/lib/crypto";
import { createClient } from "@/lib/supabase/server";

// A check reads several web pages and takes 15 to 60 seconds. It stops itself
// before the host would, so its run is always closed with a reason.
export const maxDuration = 120;
const STOP_AFTER_MS = 105_000;

const respond = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

function placeFrom(body: unknown): Place | null {
  const b = (body ?? {}) as Record<string, unknown>;
  const city = (v: unknown) => (typeof v === "string" ? cityFor(v) : null);
  if (b.kind === "hotel") {
    const c = city(b.place);
    return c && { kind: "hotel", place: c.key };
  }
  const from = city(b.from), to = city(b.to);
  return b.kind === "flight" && from && to && from.key !== to.key ? { kind: "flight", place: routeKey(from, to) } : null;
}

/** "Check prices again": one route, or one city's hotels, looked up now. */
export async function POST(req: Request) {
  const sb = await createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return respond({ error: "Sign in to check prices." }, 401);
  const place = placeFrom(await req.json().catch(() => null));
  if (!place) return respond({ error: "Choose a city first." }, 400);

  try {
    const [settings, runs] = await Promise.all([
      sb.from("user_settings").select("anthropic_key_encrypted").eq("user_id", user.id).maybeSingle(),
      loadRuns(sb, user.id, 2),
    ]);
    if (settings.error) throw settings.error;
    if (!settings.data?.anthropic_key_encrypted) return respond({ error: "Add your Anthropic key in Cards, Settings to check prices." }, 409);

    const now = Date.now();
    if (runs.some((r) => r.kind === place.kind && r.place === place.place && isRunning(r, now))) {
      return respond({ error: `${placeName(place.place)} is already being checked.` }, 409);
    }
    const today = runs.filter((r) => r.trigger === "button" && now - Date.parse(r.started_at) < 86400000).length;
    if (today >= BUTTON_LIMIT) return respond({ error: `That’s ${BUTTON_LIMIT} checks in a day. Try again tomorrow.` }, 429);

    const client = new Anthropic({ apiKey: decrypt(settings.data.anthropic_key_encrypted), maxRetries: 1 });
    const { ok, found, summary } = await refreshPlace(sb, client, user.id, place, "button", { signal: AbortSignal.timeout(STOP_AFTER_MS) });
    return respond({ ok, found, summary }, ok ? 200 : 502);
  } catch (e) {
    console.error("[prices]", e instanceof Error ? e.message : (e as { message?: string })?.message ?? e);
    return respond({ error: "Couldn’t check prices. Please try again." }, 503);
  }
}
