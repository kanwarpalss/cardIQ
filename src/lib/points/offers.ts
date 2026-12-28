// Deals on the Points screens: what an offer means for his own cards, and what
// the Axis rate change costs him. Pure; the figures come from deals/score.ts
// and the transfer rules, never from a guess here.

import { cheapestMove } from "@/lib/award-prices/plan";
import type { Assessment, ScoreCard } from "@/lib/deals/score";
import { assessDeal, comparableKey, rankDeals } from "@/lib/deals/score";
import { BANK_NAMES } from "@/lib/deals/manual";
import { scoreWallet } from "@/lib/deals/status";
import { isManualOnly } from "@/lib/deals/manual";
import type { StoredDeal } from "@/lib/deals/types";
import { fmtDate, fmtNum } from "@/lib/format";
import { istDay } from "@/lib/rewards/dates";
import { RANK_AT } from "@/lib/transfer-partners/math";
import type { ProgramKey } from "@/lib/transfer-partners/programs";
import { cardShort, chainRatio, progName, progUnit } from "./labels";
import { bestWay, keeps, RATE_CHANGE_EXAMPLE, type MapCard } from "./wallet";

/** Ended offers stay in the folded list this long. */
const ENDED_SHOWN_DAYS = 60;
/** Two sources often date one sale a day or two apart (time zones, "through"). */
const SAME_END_DAYS = 3;
const DAY = 86400000;

/** `also`: other reports of the same sale, folded into this row. */
export type Offer = { d: StoredDeal; a: Assessment; also: StoredDeal[] };

/** One row per sale. An offer is folded into another for the same thing that
 *  pays at least as much and lasts as long, so nothing better is ever hidden.
 *  One that was sent to him personally, or hasn't started, never stands in for
 *  one he can use now. Offers without a figure, and his own, always keep a row. */
function foldRepeats(offers: { d: StoredDeal; a: Assessment }[], today: string): Offer[] {
  const end = (d: StoredDeal) => (d.ends_on ? Date.parse(d.ends_on) : null);
  const kept: Offer[] = [];
  // Best first, so whatever is already kept pays at least as much.
  const byBest = [...offers].sort((x, y) => (y.a.multiplier ?? 0) - (x.a.multiplier ?? 0) || (end(x.d) ?? Infinity) - (end(y.d) ?? Infinity));
  for (const { d, a } of byBest) {
    const ends = end(d);
    const into = a.multiplier == null || ends == null || isManualOnly(d) ? undefined : kept.find((k) => {
      const until = end(k.d);
      if ((k.d.targeted && !d.targeted) || (k.d.starts_on && k.d.starts_on > today)) return false;
      return comparableKey(k.d) === comparableKey(d) && until != null && ends <= until + SAME_END_DAYS * DAY;
    });
    if (into) into.also.push(d);
    else kept.push({ d, a, also: [] });
  }
  const row = new Map(kept.map((k) => [k.d.id, k]));
  return offers.flatMap(({ d }) => row.get(d.id) ?? []); // back in the ranked order
}

export const scoreCards = (productKeys: string[]): ScoreCard[] =>
  scoreWallet(productKeys).cards.map((c) => ({ ...c, short: cardShort(c.product_key) }));

export function sortOffers(deals: StoredDeal[], cards: ScoreCard[], now: number): { live: Offer[]; other: Offer[]; ended: Offer[] } {
  const today = istDay(new Date(now));
  const all = rankDeals(deals.map((d) => ({ d, assessment: assessDeal(d, cards, deals, today) }))).map(({ d, assessment }) => ({ d, a: assessment }));
  const running = all.filter((o) => o.a.status !== "ended");
  return {
    live: foldRepeats(running.filter((o) => o.a.reach !== "not_yours"), today),
    other: foldRepeats(running.filter((o) => o.a.reach === "not_yours"), today),
    ended: all.filter((o) => o.a.status === "ended" && Date.parse(o.d.last_seen_at) >= now - ENDED_SHOWN_DAYS * DAY)
      .sort((x, y) => Date.parse(y.d.last_seen_at) - Date.parse(x.d.last_seen_at)).map((o) => ({ ...o, also: [] })),
  };
}

/** What the offer means for him, in one line. */
export function forYou(d: StoredDeal, a: Assessment, cards: MapCard[]): string {
  if (a.reach === "not_yours") return a.reachNote;
  const unit = progUnit(d.program);
  // "Buy status points", "earn a voucher": no figure to work with, so no claim.
  if (a.multiplier == null && d.kind !== "ratio_change") return "Read the offer first, it doesn’t give a rate";
  if (d.kind === "buy_points") {
    const ways = cards.flatMap((c) => {
      const way = bestWay(c.now, d.program);
      return way ? [{ c, way }] : [];
    }).sort((x, y) => keeps(y.way) - keeps(x.way));
    if (!ways.length) return "None of your cards move here, so buying is the way in";
    const [{ c, way }] = ways;
    return `${c.name} moves here at ${chainRatio(way.hops).text}, no cash needed`;
  }
  const best = a.routes.filter((r) => r.boosted != null).sort((x, y) => y.boosted! - x.boosted!)[0];
  if (best) return `${fmtNum(RANK_AT)} ${best.card} points become ${fmtNum(best.boosted!)} ${unit}, not ${fmtNum(best.normal!)}`;
  if (a.routes[0] && a.routes[0].via !== d.program) return `Move ${a.routes[0].card} points to ${progName(a.routes[0].via)} first, then on`;
  return a.reachNote;
}

/** Transfer bonuses running now, worded for a trip in Plan. */
export function planOffers(live: Offer[]): Partial<Record<ProgramKey, string>> {
  const out: Partial<Record<ProgramKey, string>> = {};
  for (const { d, a } of live) {
    if (d.kind !== "transfer_bonus" || a.reach !== "yours" || d.bonus_pct == null || out[d.program]) continue;
    const from = d.from_bank ? `${BANK_NAMES[d.from_bank]} points` : d.from_program ? `${progName(d.from_program)} ${progUnit(d.from_program)}` : "points";
    out[d.program] = `${from} moved to ${progName(d.program)} earn ${d.bonus_pct}% extra${d.ends_on ? ` until ${fmtDate(d.ends_on)}` : " right now"}, so you may need fewer than shown.`;
  }
  return out;
}

/** What the example trip's miles cost from Magnus now, and once the new rates start. */
export function rateChangeCost(cards: MapCard[]): { program: ProgramKey; units: number; unit: string; now: number; later: number } | null {
  const card = cards.find((c) => c.product_key === "axis_magnus_burgundy");
  if (!card) return null;
  const { program, units } = RATE_CHANGE_EXAMPLE;
  const cost = (spec: MapCard["now"]) => cheapestMove({ id: card.product_key, name: card.name, unit: card.unit, balance: card.balance, spec }, program, units)?.points;
  const now = cost(card.now), later = cost(card.later);
  return now && later && later > now ? { program, units, unit: card.unit, now, later } : null;
}
