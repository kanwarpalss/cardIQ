// The sentences Plan shows about a trip: the best way, the steps, what to know
// first. Kept apart from the screen so every sentence is tested against the
// numbers it describes; transfers can't be undone, so a wrong one costs points.

import { cheapestMove, nightsCharged, pointsNeeded, type Move, type Option, type Source } from "@/lib/award-prices/plan";
import { fmtDate, fmtNum } from "@/lib/format";
import { chainRatio, hostOf, inWords, isHotel, listOf, lowerFirst, plural, progName, progUnit } from "./labels";
import type { Batch } from "./wallet";

const DAY = 86400000;
const daysTo = (on: string, today: string) => Math.round((Date.parse(`${on}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY);

/** "56,250 Magnus EDGE points", "20,000 Infinia points". */
export const amountFrom = (points: number, s: Pick<Source, "name" | "unit">) => `${fmtNum(points)} ${s.name} ${inWords(s.unit)}`;

/** " through Finnair", or nothing for a direct transfer. */
const through = (m: Move) => (m.hops.length > 1 ? ` through ${listOf(m.hops.slice(0, -1).map((h) => progName(h.program)))}` : "");

const flightLine = (o: Option) => `${o.price.title}${o.price.detail ? `, ${lowerFirst(o.price.detail)}` : ""}.`;

export type Best = { label: string; reached: boolean; headline: string; reason: string };

/** The panel at the top of a result. `today` is the day in India. */
export function bestWords(o: Option, units: number, today: string, next?: Batch): Best {
  const { price, topUp: t } = o;
  const hotel = isHotel(price.program);
  const prog = progName(price.program), unit = progUnit(price.program);
  const lead = hotel ? `${plural(units, "night")}.` : flightLine(o);
  const label = "Best way";

  if (t.short > 0) return { label: "Closest option", reached: false, ...shortWords(o, lead) };

  if (t.gap === 0) {
    const days = next ? daysTo(next.on, today) : Infinity;
    const soon = days >= 0 && days <= 365
      ? next!.amount != null
        ? ` ${fmtNum(next!.amount)} of your ${unit} expire on ${fmtDate(next!.on)}, so spend these first.`
        : ` Your ${unit} expire on ${fmtDate(next!.on)}, so spend these first.`
      : "";
    return {
      label, reached: true,
      headline: hotel ? `${price.title}, on your ${prog} ${unit}` : `Use the ${prog} ${unit} you already have`,
      reason: hotel ? `${plural(units, "night")}, nothing to transfer.${soon}` : `${lead}${soon}`,
    };
  }

  if (t.moves.length === 1) {
    const [m] = t.moves;
    const has = (t.have ?? 0) > 0;
    const how = has
      ? `You are ${fmtNum(t.gap)} short: move ${amountFrom(m.points, m.source)}${through(m)}, ${chainRatio(m.hops).text}.`
      : `Move ${amountFrom(m.points, m.source)}${through(m)}, ${chainRatio(m.hops).text}.`;
    return {
      label, reached: true,
      headline: hotel ? `${price.title}, on ${has ? "topped-up " : ""}${prog} ${unit}`
        : has ? `Top up your ${prog} ${unit}` : `Move ${m.source.name} ${inWords(m.source.unit)} to ${prog}`,
      reason: `${lead} ${how}`,
    };
  }

  return {
    label, reached: true,
    headline: hotel ? `${price.title}, on points from ${listOf(t.moves.map((m) => m.source.name))}`
      : `Combine ${listOf(t.moves.map((m) => m.source.name))} into ${prog}`,
    reason: `${lead} Move ${listOf(t.moves.map((m) => `${amountFrom(m.points, m.source)}${through(m)}`))}.`,
  };
}

function shortWords(o: Option, lead: string): { headline: string; reason: string } {
  const { topUp: t, price } = o;
  const prog = progName(price.program), unit = progUnit(price.program);
  const w = t.wanted;
  if (!w) {
    return { headline: `None of your cards move points to ${prog}`, reason: `${lead} It takes ${fmtNum(o.total)} ${prog} ${unit}${t.have ? `, and you have ${fmtNum(t.have)}` : ""}.` };
  }
  return { headline: `You are ${fmtNum(t.short)} ${prog} ${unit} short`, reason: `${lead} That counts every point you could move. ${whyShort(w)}` };
}

/** Why the cheapest single move can't happen: no balance, too small, or a cap. */
export function whyShort(m: Move): string {
  const need = `With one card it would take ${amountFrom(m.points, m.source)}`;
  if (m.source.balance == null) return `${need}, and that card has no saved balance.`;
  if (m.source.balance < m.points) return `${need}, and you have ${fmtNum(m.source.balance)}.`;
  if (m.over) return `${need}, and the bank moves at most ${fmtNum(m.over.points)} a ${m.over.per}.`;
  return `${need}.`;
}

/** What to do, in order. `units` is travellers for a flight, nights for a stay. */
export function stepsFor(o: Option, units: number): string[] {
  const { price } = o;
  const hotel = isHotel(price.program);
  const steps = [hotel ? "Check the points price for your dates." : `Find ${units > 1 ? `${units} seats` : "the seat"} on ${price.title}.`];
  for (const m of o.topUp.moves) {
    steps.push(`Move ${amountFrom(m.points, m.source)} to ${progName(m.hops[0].program)}.`);
    m.hops.slice(1).forEach((h, i) => {
      const from = m.hops[i].program;
      steps.push(`Move the ${progUnit(from)} from ${progName(from)} to ${progName(h.program)}, ${h.ratio.from}:${h.ratio.to}.`);
    });
  }
  steps.push(`Book with ${progName(price.program)}.`);
  return steps;
}

/** Points the same card needs without the stop on the way, when it could go direct. */
function directCost(m: Move, units: number): number | null {
  const target = m.hops[m.hops.length - 1].program;
  const direct = m.source.spec?.partners.find((p) => p.program === target);
  if (!direct || m.hops.length < 2) return null;
  return pointsNeeded({ product_key: m.source.id, hops: [{ program: target, ratio: direct.ratio }] }, units, m.source.spec, direct.min_units);
}

/** Things worth knowing before moving anything, most important first. */
export function goodToKnow(o: Option, units: number, opts: { sources: Source[]; hiltonStatus?: boolean }): string[] {
  const { price, topUp: t } = o;
  const out: string[] = [];
  const [m] = t.moves;
  if (t.short > 0) out.push(t.wanted ? whyShort(t.wanted) : `None of your cards move points to ${progName(price.program)}.`);
  if (o.later != null) out.push(`From 1 January the same ${isHotel(price.program) ? "stay" : "trip"} takes ${amountFrom(o.later, (m ?? t.wanted!).source)}.`);
  if (t.moves.length === 1 && m.hops.length > 1) {
    const direct = directCost(m, t.gap);
    const stops = listOf(m.hops.slice(0, -1).map((h) => progName(h.program)));
    if (direct != null && direct > m.points) {
      out.push(`Going straight to ${progName(price.program)} would take ${fmtNum(direct)}. The ${stops} step saves ${fmtNum(direct - m.points)}.`);
    }
    out.push("The name must match on every account you move through.");
  }
  if (t.maybe) out.push(`${t.maybe.source.name} would need only ${fmtNum(t.maybe.points)} points. Add its balance to compare.`);
  if (t.moves.length === 1 && m.lands > t.gap) out.push(`${fmtNum(m.lands - t.gap)} ${progUnit(price.program)} will be left over, because the bank moves round amounts.`);
  if (price.program === "marriott") {
    out.push(units >= 5 ? "Marriott charges you for four nights out of every five." : "Stay five nights and Marriott charges you for four.");
  }
  if (price.program === "hilton" && opts.hiltonStatus && units >= 5) out.push("Your Hilton status makes every fifth night free.");
  if (price.kind === "hotel") out.push(`From ${fmtNum(price.points)} points a night.${price.moves ? " Busy dates can cost a lot more." : ""}`);
  else if (price.moves) out.push("This price moves with demand, so expect more on busy dates.");
  if (price.previous_points && price.previous_points !== price.points) {
    out.push(`${price.previous_points < price.points ? "Up" : "Down"} from ${fmtNum(price.previous_points)} at an earlier check.`);
  }
  return out;
}

/** "Price from mainlymiles.com, checked 27 Dec 2026". */
export const sourceLine = (o: Option) => `Price from ${hostOf(o.price.source_url) ?? "its source"}, checked ${fmtDate(o.price.checked_on)}`;

/** "Another hotel?": can this many points a night be covered, and from where. */
export function anyHotel(program: Option["price"]["program"], perNight: number, nights: number, have: number | null, sources: Source[], hiltonStatus = false): { covered: boolean; text: string; extra: string | null } | null {
  if (!Number.isSafeInteger(perNight) || perNight <= 0 || perNight > 10_000_000) return null;
  const total = perNight * nightsCharged(program, nights, hiltonStatus);
  if (have != null && have >= total) return { covered: true, text: `${fmtNum(total)} of your ${fmtNum(have)} points.`, extra: null };
  const gap = total - (have ?? 0);
  const all = sources.filter((s) => s.program !== program).map((s) => cheapestMove(s, program, gap)).filter((m): m is Move => !!m)
    .sort((a, b) => a.points - b.points);
  const pick = all.find((m) => m.source.balance != null && m.source.balance >= m.points && !m.over);
  const unknown = all.find((m) => m.source.balance == null && (!pick || m.points < pick.points));
  const lead = `${fmtNum(gap)} short for ${plural(nights, "night")}.`;
  return {
    covered: false,
    text: `${lead} ${pick ? `Move ${fmtNum(pick.points)} of your ${amountFrom(pick.source.balance!, pick.source)}.`
      : all.length ? "No single saved balance covers it." : "None of your cards move points here."}`,
    extra: unknown ? `${unknown.source.name} would need ${fmtNum(unknown.points)}. Add its balance to compare.` : null,
  };
}
