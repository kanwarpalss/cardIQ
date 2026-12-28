// Which Points tab is open and which trip is on screen, as they appear in the
// address bar, so a reload, a bookmark or the Back button lands where he was.

import { cityFor, placeName } from "@/lib/award-prices/places";
import { PROGRAMS, type ProgramKey } from "@/lib/transfer-partners/programs";

export type PointsView = "plan" | "map" | "accounts" | "deals";

export type Trip = { kind: "flight"; from: string; to: string } | { kind: "hotel"; place: string };

/** `trip` stays put while he looks at another tab, so Plan reopens on it.
 *  `only` narrows Plan's start page to one programme ("Plan with KrisFlyer"). */
export type PointsRoute = { view: PointsView; trip: Trip | null; only: ProgramKey | null };
export const START: PointsRoute = { view: "plan", trip: null, only: null };

const VIEW_PARAM: Record<PointsView, string> = {
  plan: "points", map: "points-map", accounts: "points-accounts", deals: "points-deals",
};

/** Addresses used before Points replaced Rewards and Partners. */
const OLD_PARAM: Record<string, PointsView> = {
  rewards: "plan", partners: "map", "partner-transfers": "map", "partner-accounts": "accounts",
};

/** Links from other screens ("miles", "deals", the old "Partners" tab). */
export function viewForLink(tab: string, sub?: string): PointsView {
  if (sub === "map" || sub === "partners" || sub === "transfers") return "map";
  if (sub === "accounts" || sub === "points" || sub === "miles" || sub === "vouchers") return "accounts";
  if (sub === "deals") return "deals";
  return tab === "Partners" ? "map" : "plan";
}

/** The key this trip's prices are saved under: "BLR>SIN" or "SIN". */
export const tripPlace = (t: Trip) => (t.kind === "flight" ? `${t.from}>${t.to}` : t.place);
export const tripName = (t: Trip) => placeName(tripPlace(t));

export function tripOf(kind: "flight" | "hotel", place: string): Trip {
  const [from, to] = place.split(">");
  return kind === "flight" ? { kind, from, to } : { kind, place };
}

const key = (text: string | null | undefined) => (text ? cityFor(text)?.key ?? null : null);

function readTrip(params: URLSearchParams): Trip | null {
  const fly = params.get("fly");
  if (fly) {
    const parts = fly.split("_"); // a typed place's key can hold a hyphen
    const from = key(parts[0]), to = key(parts[1]);
    return parts.length === 2 && from && to && from !== to ? { kind: "flight", from, to } : null;
  }
  const place = key(params.get("stay"));
  return place ? { kind: "hotel", place } : null;
}

/** Where a Points address leads, or null when the address isn't a Points one. */
export function readRoute(params: URLSearchParams): PointsRoute | null {
  const param = params.get("view") ?? "";
  const view = (Object.keys(VIEW_PARAM) as PointsView[]).find((v) => VIEW_PARAM[v] === param)
    ?? (Object.hasOwn(OLD_PARAM, param) ? OLD_PARAM[param] : null);
  if (!view) return null;
  const only = params.get("with") ?? "";
  return { view, trip: readTrip(params), only: Object.hasOwn(PROGRAMS, only) ? (only as ProgramKey) : null };
}

/** Writes a Points address, or with null clears one when he leaves Points. */
export function writeRoute(params: URLSearchParams, route: PointsRoute | null): void {
  for (const name of ["fly", "stay", "with"]) params.delete(name);
  if (!route) return;
  params.set("view", VIEW_PARAM[route.view]);
  if (route.trip?.kind === "flight") params.set("fly", `${route.trip.from}_${route.trip.to}`);
  else if (route.trip) params.set("stay", route.trip.place);
  if (route.only) params.set("with", route.only);
}
