// The sentences Plan shows about a trip: the best way, the steps, what to know
// first. Kept apart from the screen so every sentence is tested against the
// numbers it describes; transfers can't be undone, so a wrong one costs points.

import { bookerOf, fillStay, heldBy, pointsNeeded, type Move, type Option, type Person, type Source, type Wallet } from "@/lib/award-prices/plan";
import { fmtDate, fmtNum } from "@/lib/format";
import { MEMBER_RULES } from "@/lib/transfer-partners/member-rules";
import type { ProgramKey } from "@/lib/transfer-partners/programs";
import { chainRatio, hostOf, inWords, isHotel, listOf, lowerFirst, plural, progName, progUnit } from "./labels";
import type { Batch } from "./wallet";

const DAY = 86400000;
const daysTo = (on: string, today: string) => Math.round((Date.parse(`${on}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY);

/** "your", "Asha’s". */
const whose = (who: Person) => (who ? `${who}’s` : "your");
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** Said of a family member's points once they have reached that person's own account. */
const across = (m: Move, theirs: string) => (m.share!.how === "pool"
  ? `pool ${theirs} with ${m.share!.to ? `${m.share!.to}’s` : "yours"} for free`
  : `send ${theirs} to ${whose(m.share!.to)} account for free`);

/** "56,250 Magnus EDGE points", "20,000 points from Asha’s HSBC Premier". */
export const amountFrom = (points: number, s: Pick<Source, "name" | "unit" | "owner">) =>
  (s.owner ? `${fmtNum(points)} ${inWords(s.unit)} from ${s.name}` : `${fmtNum(points)} ${s.name} ${inWords(s.unit)}`);

/** " through Finnair", or nothing for a direct transfer. */
const through = (m: Move) => (m.hops.length > 1 ? ` through ${listOf(m.hops.slice(0, -1).map((h) => progName(h.program)))}` : "");

/** One transfer as a sentence, all the way into the account that books. */
function moveLine(m: Move): string {
  if (m.share && !m.hops.length) return `${capital(across(m, amountFrom(m.points, m.source)))}.`;
  const prog = progName(m.hops[m.hops.length - 1].program);
  const last = m.share ? ` Then ${across(m, m.share.from ? `${m.share.from}’s ${prog} ${progUnit(m.hops[m.hops.length - 1].program)}` : `your ${prog} ${progUnit(m.hops[m.hops.length - 1].program)}`)}.` : "";
  return `Move ${amountFrom(m.points, m.source)}${through(m)}, ${chainRatio(m.hops).text}.${last}`;
}

const flightLine = (o: Option) => `${o.price.title}${o.price.detail ? `, ${lowerFirst(o.price.detail)}` : ""}.`;

export type Best = { label: string; reached: boolean; headline: string; reason: string };

/** The panel at the top of a result. `today` is the day in India. */
export function bestWords(o: Option, units: number, today: string, next?: Batch): Best {
  const { price, topUp: t } = o;
  const hotel = isHotel(price.program);
  const prog = progName(price.program), unit = progUnit(price.program);
  const lead = hotel ? `${plural(units, "night")}.` : flightLine(o);
  const label = "Best way";

  const by = whose(o.by), from = o.by ? ` Book from ${by} account.` : "";

  if (t.short > 0) return { label: "Closest option", reached: false, ...shortWords(o, lead) };

  if (o.parts) {
    const each = listOf(o.parts.map((p) => `${plural(p.units, hotel ? "night" : "seat")} from ${whose(p.by)} ${prog} account`));
    return {
      label, reached: true,
      headline: hotel ? `${price.title}, on separate bookings` : `Book from ${o.parts.length === 2 ? "two" : o.parts.length} ${prog} accounts`,
      reason: `${lead} ${capital(each)}.${t.moves.length ? ` Move ${listOf(t.moves.map((m) => `${amountFrom(m.points, m.source)}${through(m)}`))}.` : " Nothing to transfer."}`,
    };
  }

  if (t.gap === 0) {
    const days = next ? daysTo(next.on, today) : Infinity;
    const soon = days >= 0 && days <= 365
      ? next!.amount != null
        ? ` ${fmtNum(next!.amount)} of ${by} ${unit} expire on ${fmtDate(next!.on)}, so spend these first.`
        : ` ${capital(by)} ${unit} expire on ${fmtDate(next!.on)}, so spend these first.`
      : "";
    return {
      label, reached: true,
      headline: hotel ? `${price.title}, on ${by} ${prog} ${unit}` : `Use the ${prog} ${unit} ${o.by ? `${o.by} already has` : "you already have"}`,
      reason: `${hotel ? `${plural(units, "night")}, nothing to transfer.` : lead}${from}${soon}`,
    };
  }

  if (t.moves.length === 1) {
    const [m] = t.moves;
    const has = (t.have ?? 0) > 0;
    const move = moveLine(m);
    const how = `${has ? `${o.by ? `${o.by} is` : "You are"} ${fmtNum(t.gap)} short: ${lowerFirst(move)}` : move}${from}`;
    return {
      label, reached: true,
      headline: hotel ? `${price.title}, on ${has ? "topped-up " : ""}${prog} ${unit}`
        : m.share && !m.hops.length ? `Use ${whose(m.share.from)} ${prog} ${unit} too`
        : has ? `Top up ${by} ${prog} ${unit}` : `Move ${m.source.name} ${inWords(m.source.unit)} to ${prog}`,
      reason: `${lead} ${how}`,
    };
  }

  return {
    label, reached: true,
    headline: hotel ? `${price.title}, on points from ${listOf(t.moves.map((m) => m.source.name))}`
      : `Combine ${listOf(t.moves.map((m) => m.source.name))} into ${prog}`,
    reason: `${lead} Move ${listOf(t.moves.map((m) => `${amountFrom(m.points, m.source)}${through(m)}`))}.${sharing(t.moves)}${from}`,
  };
}

/** The last step of a combined move: everyone else's points into one account. */
function sharing(moves: Move[]): string {
  const shared = moves.filter((m) => m.share);
  if (!shared.length) return "";
  const names = [...new Set(shared.map((m) => (m.share!.from ? `${m.share!.from}’s` : "yours")))];
  return ` Then ${across(shared[0], listOf(names))}.`;
}

function shortWords(o: Option, lead: string): { headline: string; reason: string } {
  const { topUp: t, price } = o;
  const prog = progName(price.program), unit = progUnit(price.program);
  const w = t.wanted;
  if (!w) {
    return { headline: `None of your cards move points to ${prog}`, reason: `${lead} It takes ${fmtNum(o.total)} ${prog} ${unit}${t.have ? `, and you have ${fmtNum(t.have)}` : ""}.` };
  }
  return { headline: `${o.by ? `${o.by} is` : "You are"} ${fmtNum(t.short)} ${prog} ${unit} short`, reason: `${lead} That counts every point you could move. ${whyShort(w)}` };
}

/** Why the cheapest single move can't happen: no balance, too small, or a cap. */
export function whyShort(m: Move): string {
  const need = `${m.source.spec ? "With one card" : "From one account"} it would take ${amountFrom(m.points, m.source)}`;
  if (m.source.balance == null) return `${need}, and that card has no saved balance.`;
  if (m.source.balance < m.points) return `${need}, and ${m.source.owner ? "it has" : "you have"} ${fmtNum(m.source.balance)}.`;
  if (m.over?.member) return `${need}, and one member can ${m.over.member.who === "sender" ? "send" : "receive"} at most ${fmtNum(m.over.member.most)} a ${m.over.per}.`;
  if (m.over) return `${need}, and the bank moves at most ${fmtNum(m.over.points)} a ${m.over.per}.`;
  return `${need}.`;
}

/** What to do, in order. `units` is travellers for a flight, nights for a stay. */
export function stepsFor(o: Option, units: number): string[] {
  const { price } = o;
  const hotel = isHotel(price.program);
  const steps = [hotel ? "Check the points price for your dates." : `Find ${units > 1 ? `${units} seats` : "the seat"} on ${price.title}.`];
  for (const m of o.topUp.moves) {
    if (!m.hops.length) continue;
    const owner = m.source.owner ? `${m.source.owner}’s ` : "";
    steps.push(`Move ${amountFrom(m.points, m.source)} to ${owner}${progName(m.hops[0].program)}${owner ? " account" : ""}.`);
    m.hops.slice(1).forEach((h, i) => {
      const from = m.hops[i].program;
      steps.push(`Move the ${progUnit(from)} from ${progName(from)} to ${progName(h.program)}, ${h.ratio.from}:${h.ratio.to}.`);
    });
  }
  const prog = progName(price.program), unit = progUnit(price.program);
  const sent = new Map<Person, { m: Move; units: number }>();
  for (const m of o.topUp.moves) if (m.share) sent.set(m.share.from, { m, units: (sent.get(m.share.from)?.units ?? 0) + m.lands });
  for (const [from, { m, units: n }] of sent) {
    steps.push(m.share!.how === "pool"
      ? `Join ${prog}’s free family pool with ${from ?? m.share!.to}, so both balances count.`
      : `Send ${fmtNum(n)} ${prog} ${unit} from ${whose(from)} account to ${m.share!.to ? `${m.share!.to}’s` : "yours"}. It’s free.`);
  }
  if (o.parts) for (const p of o.parts) steps.push(`Book ${plural(p.units, hotel ? "night" : "seat")} with ${prog} from ${whose(p.by)} account.`);
  else steps.push(`Book with ${prog}${o.by ? ` from ${whose(o.by)} account` : ""}.`);
  return steps;
}

/** Points the same card needs without the stop on the way, when it could go direct. */
function directCost(m: Move, units: number): number | null {
  if (m.hops.length < 2) return null;
  const target = m.hops[m.hops.length - 1].program;
  const direct = m.source.spec?.partners.find((p) => p.program === target);
  if (!direct) return null;
  return pointsNeeded({ product_key: m.source.id, hops: [{ program: target, ratio: direct.ratio }] }, units, m.source.spec, direct.min_units);
}

/** What two people's points or accounts add to a booking: the cost without
 *  them, the account it needs, the sharing rule and the booking rule. */
function familyNotes(o: Option, units: number, wallet: Pick<Wallet, "held" | "family">): string[] {
  const { program, kind } = o.price;
  const prog = progName(program), rules = MEMBER_RULES[program];
  const out: string[] = [];
  if (o.alone) out.push(`${o.parts ? "On one booking" : "Using only your own points"}, it would take ${amountFrom(o.alone.points, o.alone.source)}.`);
  const own = new Map<string, ProgramKey>();
  for (const m of o.topUp.moves) if (m.source.owner && m.source.spec && m.hops.length) own.set(m.source.owner, m.hops[0].program);
  for (const [name, first] of own) {
    if (heldBy({ ...wallet, sources: [] }, name, first) == null) {
      out.push(`${name} needs a ${progName(first)} account, because the bank only moves points to the cardholder’s own.`);
    }
  }
  if (o.topUp.moves.some((m) => m.share)) out.push(rules.shareText);
  const others = o.by != null || !!o.parts;
  if (others || (kind === "flight" && units > 1)) {
    if (rules.bookText) out.push(rules.bookText);
    else if (others) out.push(`We couldn’t confirm ${prog}’s rule on booking for someone else, so check it before you move any points.`);
  }
  return out;
}

/** Things worth knowing before moving anything, most important first. */
export function goodToKnow(o: Option, units: number, wallet: Pick<Wallet, "held" | "family" | "hiltonStatus">): string[] {
  const { price, topUp: t } = o;
  const out: string[] = [];
  const [m] = t.moves;
  if (t.short > 0) out.push(t.wanted ? whyShort(t.wanted) : `None of your cards move points to ${progName(price.program)}.`);
  if (o.later != null) out.push(`From 1 January the same ${isHotel(price.program) ? "stay" : "trip"} takes ${amountFrom(o.later, (m ?? t.wanted!).source)}.`);
  out.push(...familyNotes(o, units, wallet));
  if (t.moves.length === 1 && m.hops.length > 1) {
    const direct = directCost(m, t.gap);
    const stops = listOf(m.hops.slice(0, -1).map((h) => progName(h.program)));
    if (direct != null && direct > m.points) {
      out.push(`Going straight to ${progName(price.program)} would take ${fmtNum(direct)}. The ${stops} step saves ${fmtNum(direct - m.points)}.`);
    }
    out.push("The name must match on every account you move through.");
  }
  if (t.maybe) out.push(`${maybeLine(t.maybe, price.program, "only ")} Add its balance to compare.`);
  if (t.moves.length === 1 && m.lands > t.gap) out.push(`${fmtNum(m.lands - t.gap)} ${progUnit(price.program)} will be left over, because the bank moves round amounts.`);
  if (price.program === "marriott") {
    out.push(units >= 5 ? "Marriott charges you for four nights out of every five." : "Stay five nights and Marriott charges you for four.");
  }
  const status = o.by ? wallet.family?.find((f) => f.owner === o.by)?.hiltonStatus : wallet.hiltonStatus;
  if (price.program === "hilton" && status && units >= 5) out.push(`${capital(whose(o.by))} Hilton status makes every fifth night free.`);
  if (price.kind === "hotel") out.push(`From ${fmtNum(price.points)} points a night.${price.moves ? " Busy dates can cost a lot more." : ""}`);
  else if (price.moves) out.push("This price moves with demand, so expect more on busy dates.");
  if (price.previous_points && price.previous_points !== price.points) {
    out.push(`${price.previous_points < price.points ? "Up" : "Down"} from ${fmtNum(price.previous_points)} at an earlier check.`);
  }
  return out;
}

/** A card with no saved balance that could do it for less, and from whose account. */
function maybeLine(m: Move, program: ProgramKey, only = ""): string {
  const booker = bookerOf(m);
  return `${m.source.name} would need ${only}${fmtNum(m.points)} points${!m.share && booker ? `, booked from ${whose(booker)} own ${progName(program)} account` : ""}.`;
}

/** "Price from mainlymiles.com, checked 27 Dec 2026". */
export const sourceLine = (o: Option) => `Price from ${hostOf(o.price.source_url) ?? "its source"}, checked ${fmtDate(o.price.checked_on)}`;

/** "Another hotel?": can this many points a night be covered, and from where. */
export function anyHotel(program: ProgramKey, perNight: number, nights: number, wallet: Wallet): { covered: boolean; text: string; extra: string | null } | null {
  if (!Number.isSafeInteger(perNight) || perNight <= 0 || perNight > 10_000_000) return null;
  const { by, total, topUp: t } = fillStay(program, perNight, nights, wallet);
  if (t.gap === 0) return { covered: true, text: `${fmtNum(total)} of ${whose(by)} ${fmtNum(t.have ?? 0)} points.`, extra: null };
  const from = by ? ` Book from ${whose(by)} account.` : "";
  const [m] = t.moves;
  const how = t.short > 0 ? (t.wanted ? "Your saved balances don’t cover it." : "None of your cards move points here.")
    : t.moves.length > 1 ? `Move ${listOf(t.moves.map((x) => amountFrom(x.points, x.source)))}.${sharing(t.moves)}${from}`
    : m.source.owner || m.share ? `${moveLine(m)}${from}` : `Move ${fmtNum(m.points)} of your ${amountFrom(m.source.balance!, m.source)}.`;
  return {
    covered: false, text: `${fmtNum(t.gap)} short for ${plural(nights, "night")}. ${how}`,
    extra: t.maybe ? `${maybeLine(t.maybe, program)} Add its balance to compare.` : null,
  };
}
