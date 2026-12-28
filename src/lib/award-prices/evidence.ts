// Decides whether a web page really says what a price was reported to say.
//
// The look-up (lookup.ts) reports a price plus the words it was read from. Here
// those words are found on the page itself, and the row or sentence around them
// must agree on everything that matters: the whole number, the programme, the
// cabin, the route or hotel, one way and not an estimate. Transfers can't be
// undone, so when a page is unclear the price is dropped, never guessed.

import { PROGRAMS, type ProgramKey } from "@/lib/transfer-partners/programs";
import { priceKey, type AwardPrice, type PriceKind } from "./book";
import { CITIES, cityNames, placeName } from "./places";

/** Programmes that reprice with demand. The rest publish a fixed chart. */
const MOVING_AIRLINES: ProgramKey[] = ["air_india", "jal", "flying_blue", "united", "virgin", "etihad", "aeroplan", "qantas", "indigo"];
export const pricesMove = (program: ProgramKey) => PROGRAMS[program].kind === "hotel" || MOVING_AIRLINES.includes(program);

export type FoundPrice = AwardPrice & { source_title: string; evidence: string };
type Where = { kind: PriceKind; place: string; today: string };

// ── A page, as lines and table rows ─────────────────────────────────────────

type Cell = { at: number; column: number; text: string };
type Line = {
  /** Where this line starts in the page's text. */
  at: number;
  text: string;
  /** Set for a table row, with each cell's place in `text`. */
  cells: Cell[] | null;
  /** Column headings of the table the row is in. */
  header: string[] | null;
  /** The section heading above it. */
  heading: string;
};
export type Page = { title: string; text: string; lines: Line[] };
export type Pages = Map<string, Page>;

const stripLinks = (s: string) => s.normalize("NFKC").toLowerCase()
  .replace(/!\[[^\]]*\]\([^)]*\)/g, " ").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1 ");
const tidy = (s: string) => s
  .replace(/[\u00ad\u034f\u200b-\u200f\u2060\ufeff]/g, "").replace(/[’‘]/g, "'").replace(/[“”]/g, '"')
  .replace(/[‐-―−]/g, "-").replace(/[|*_#`\\]/g, " ").replace(/\s+/g, " ").trim();
/** Same words, whatever the spacing, links, table bars or curly quotes. */
export const plainText = (s: string) => tidy(stripLinks(s));

export function readPage(title: string, body: string): Page {
  const lines: Line[] = [];
  let at = 0, heading = "";
  let header: string[] | null = null, rowAbove: string[] | null = null;
  for (const raw of stripLinks(body).split(/\r?\n/)) {
    if (raw.split("|").length > 2) {
      const all = raw.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(tidy);
      if (all.every((c) => /^:?-*:?$/.test(c)) && raw.includes("-")) { header = rowAbove; continue; }
      const cells: Cell[] = [];
      let text = "";
      all.forEach((c, column) => {
        if (!c) return;
        if (text) text += " ";
        cells.push({ at: text.length, column, text: c });
        text += c;
      });
      rowAbove = all;
      if (!text) continue;
      lines.push({ at, text, cells, header, heading });
      at += text.length + 1;
      continue;
    }
    header = rowAbove = null;
    const text = tidy(raw);
    if (!text) continue;
    if (/^\s*#{1,6}\s/.test(raw)) heading = text;
    lines.push({ at, text, cells: null, header: null, heading });
    at += text.length + 1;
  }
  return { title, text: lines.map((l) => l.text).join("\n"), lines };
}

export const pageKey = (url: string) => {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:"
      ? `${u.hostname.replace(/^www\./, "")}${decodeURI(u.pathname).replace(/\/+$/, "")}${u.search}` : null;
  } catch { return null; }
};

// ── Numbers ─────────────────────────────────────────────────────────────────

const MONEY_BEFORE = /(?:[$€£₹¥]|\b(?:rs\.?|inr|usd|sgd|aud|cad|eur|gbp|aed))\s?$/i;

/** Everywhere `text` states `n` as points: 45,000 · 45000 · 45 000 · 45k ·
 *  1,45,000. Never as part of a longer number, and never an amount of money. */
export function pointsAt(text: string, n: number): number[] {
  const grouped = (gap: string) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, gap);
  const forms = [grouped("[,.]?")];
  if (n >= 100000) forms.push(n.toLocaleString("en-IN"));
  if (n >= 1000 && n % 100 === 0) forms.push(`${String(n / 1000).replace(".", "\\.")} ?k(?![a-z])`);
  const after = "(?!\\d|[,.]\\d)";
  const found = [...text.matchAll(new RegExp(`(?<![\\d.,])(?:${forms.join("|")})${after}`, "gi"))];
  // "45 000" needs a stricter look back than "45,000": in "145 000" the digit
  // before belongs to the number, in "$455 45,000" it is the next column.
  if (n >= 1000) found.push(...text.matchAll(new RegExp(`(?<![\\d.,]|\\d )${grouped(" ")}${after}`, "g")));
  return [...new Set(found.map((m) => m.index))].filter((i) => !MONEY_BEFORE.test(text.slice(Math.max(0, i - 6), i))).sort((a, b) => a - b);
}
export const statesNumber = (text: string, n: number) => pointsAt(text, n).length > 0;

/** The currency the page itself puts on an amount. Reading the symbol is safer
 *  than asking: "$" on a page about Singapore came back as Singapore dollars. */
function currencyOn(text: string, amount: number): string | null {
  const n = String(amount).replace(/\B(?=(\d{3})+(?!\d))/g, ",?");
  const m = new RegExp(`(s\\$|sgd ?|a\\$|aud ?|c\\$|cad ?|us\\$|usd ?|\\$|€|eur ?|£|gbp ?|₹|inr ?|rs\\.? ?|aed ?)${n}(?:\\.\\d\\d?)?(?![\\d,]) ?(cad|aud|sgd|usd|eur|gbp)?`, "i").exec(text);
  if (!m) return null;
  if (m[2]) return m[2].toUpperCase();
  const mark = m[1].trim().toLowerCase().replace(".", "");
  const known: Record<string, string> = { "s$": "SGD", "a$": "AUD", "c$": "CAD", "us$": "USD", "$": "USD", "€": "EUR", "£": "GBP", "₹": "INR", rs: "INR" };
  return known[mark] ?? mark.toUpperCase();
}

// ── Finding the quoted words ────────────────────────────────────────────────

type Spot = { line: Line; price: number };

/** Each place on the page where the quoted words state the points. Cells of a
 *  row may have other cells between them, but must all be in that one row. */
function findSpots(page: Page, quote: string, points: number): { spots: Spot[]; quoted: boolean } {
  const spots: Spot[] = [];
  let quoted = false;
  const add = (line: Line, from: number, to: number) => {
    for (const price of pointsAt(line.text, points)) if (price >= from && price < to) spots.push({ line, price });
  };
  const whole = plainText(quote);
  const flat = page.text.replace(/\n/g, " ");
  for (let at = flat.indexOf(whole); at >= 0 && spots.length < 20; at = flat.indexOf(whole, at + 1)) {
    quoted = true;
    for (const line of page.lines) add(line, at - line.at, at + whole.length - line.at);
  }
  if (spots.length) return { spots, quoted };

  const all = quote.split("|").map(plainText).filter(Boolean);
  const cells = all.slice(0, all.findIndex((c) => statesNumber(c, points)) + 1);
  if (cells.length < 2 || cells.join(" ").length < 12) return { spots, quoted };
  for (const line of page.lines) {
    const gap = line.cells ? 400 : 120;
    for (let start = line.text.indexOf(cells[0]); start >= 0; start = line.text.indexOf(cells[0], start + 1)) {
      let end = start + cells[0].length, last = start;
      const inOrder = cells.slice(1).every((cell) => {
        last = line.text.indexOf(cell, end);
        if (last < 0 || last - end > gap) return false;
        end = last + cell.length;
        return true;
      });
      if (inOrder) { quoted = true; add(line, last, end); }
    }
  }
  return { spots, quoted };
}

/** The row, or the part of a long paragraph, that a price belongs to. */
const nearby = ({ line, price }: Spot) =>
  line.cells || line.text.length <= 400 ? line.text : line.text.slice(Math.max(0, price - 150), price + 150);

// ── Whose price, which cabin, which trip ────────────────────────────────────

/** Airline names, as opposed to programme names: a row may list who flies the
 *  seat as well as whose miles pay for it. */
const AIRLINES = new Set(["singapore airlines", "air canada", "united airlines", "turkish airlines", "lufthansa", "air india", "thai airways", "eva air",
  "ethiopian airlines", "avianca", "qatar airways", "british airways", "iberia", "finnair", "cathay", "jal", "japan airlines", "qantas", "american airlines",
  "air france", "klm", "vietnam airlines", "virgin atlantic", "etihad", "airasia", "hainan airlines", "spicejet", "indigo"]);
const CLUB: Partial<Record<ProgramKey, RegExp>> = { ba_avios: /\bba\b|british/, qatar_avios: /qatar/, iberia: /iberia/, finnair: /finnair/ };

type Named = { key: ProgramKey; at: number; end: number; airline: boolean };
function named(text: string, kind: PriceKind): Named[] {
  const out: Named[] = [];
  for (const p of Object.values(PROGRAMS)) {
    if ((p.kind === "hotel") !== (kind === "hotel")) continue;
    for (const alias of p.aliases) {
      const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      for (const m of text.matchAll(new RegExp(`(?<![\\p{L}\\d])${escaped}${alias.length <= 3 ? "(?![\\p{L}\\d])" : ""}`, "gu"))) {
        out.push({ key: p.key as ProgramKey, at: m.index, end: m.index + alias.length, airline: AIRLINES.has(alias) });
      }
    }
  }
  return out.sort((a, b) => a.at - b.at || a.end - b.end);
}

/** Whose price it is: the programme named last before it. Null when it is the
 *  claimed one, else why not. */
function wrongProgram(page: Page, spot: Spot, program: ProgramKey, kind: PriceKind): string | null {
  const other = "price belongs to another programme";
  const { line, price } = spot;
  const before = line.text.slice(0, price);
  const list = named(before, kind);
  const last = list.at(-1);
  if (CLUB[program]) {
    // "Avios (BA / Qatar / Finnair)": one price, shared by those clubs.
    const shared = [...before.matchAll(/avios\s*\(([^)]*)\)/g)].at(-1);
    if (shared && CLUB[program]!.test(shared[1]) && !list.some((n) => n.at >= shared.index + shared[0].length)) return null;
  }
  if (last) {
    if (last.key !== program) return other;
    // "Aeroplan | Singapore Airlines | 45,000" is Aeroplan's price.
    const owner = last.airline && list.filter((n) => !n.airline && n.key !== program).at(-1);
    return owner && !/\d[\d,.]{3,}/.test(before.slice(owner.end, last.at)) ? other : null;
  }
  const next = named(line.text.slice(price, price + 80), kind)[0];
  if (next) return next.key === program ? null : other;
  // Nothing in the row or sentence itself: the section or page must be about it.
  const heading = named(line.heading, kind);
  if (heading.length) return heading.some((n) => n.key === program) ? null : other;
  const title = new Set(named(plainText(page.title), kind).map((n) => n.key));
  if (title.size) return title.size === 1 && title.has(program) ? null : other;
  if (line.cells) return "row doesn't name the programme";
  const back = named(page.text.slice(Math.max(0, line.at - 1500), line.at), kind).at(-1);
  return back?.key === program ? null : back ? other : "page never names the programme";
}

type Cabins = { economy: boolean; business: boolean; premium: boolean };
const cabinsIn = (s: string): Cabins => {
  const rest = s.replace(/\bprem(?:ium)?\.? eco(?:nomy)?\b/g, " ");
  return { premium: rest !== s, economy: /\beconomy\b/.test(rest), business: /\b(?:business|first[- ]class)\b/.test(rest) };
};

/** The column heading decides, then the row, then the section above it. */
function wrongCabin(spot: Spot, quote: string, style: "economy" | "luxury"): string | null {
  const { line, price } = spot;
  const cell = line.cells?.filter((c) => c.at <= price).at(-1);
  for (const words of [cell && line.header?.[cell.column], line.cells ? line.text : quote, line.heading]) {
    if (!words) continue;
    const c = cabinsIn(words);
    if (c.premium && !c.economy && !c.business) return "price is for premium economy";
    if (c.economy !== c.business) return c.business === (style === "luxury") ? null : "price is for the other cabin";
  }
  return null;
}

const words = (s: string) => plainText(s).normalize("NFD").replace(/\p{M}/gu, "").match(/[a-z0-9]+/g) ?? [];
const says = (text: string, names: string[]) => {
  const all = ` ${words(text).join(" ")} `;
  return names.some((n) => all.includes(` ${words(n).join(" ")} `));
};

/** The page, or the row itself, must be about this route. */
function wrongRoute(page: Page, url: string, spot: Spot, place: string): string | null {
  const [from, to] = place.split(">").map(cityNames);
  const row = nearby(spot);
  const about = `${page.title} ${url}`;
  if (says(about, from) && says(about, to)) {
    // Such pages also list other routes ("Bangalore to Dubai from 9,000").
    const elsewhere = CITIES.some((c) => !to.includes(c.name) && !from.includes(c.name) && says(row, [`to ${c.name}`]));
    return elsewhere && !says(row, to) ? "price is for another route" : null;
  }
  // A code counts in a row only in brackets: "del" and "sin" are also words.
  const inRow = (names: string[]) => says(row, names.filter((n) => !/^[A-Z]{3}$/.test(n))) || names.some((n) => row.includes(`(${n.toLowerCase()})`));
  return inRow(from) && inRow(to) ? null : `page isn't about ${placeName(place)}`;
}

const GENERIC = new Set(["the", "hotel", "hotels", "resort", "resorts", "spa", "and", "by", "a", "an", "at", "in", "of"]);

/** A hotel's name must be in the price's own row, or in the text since the
 *  last price, so it can't take the next hotel's. */
function wrongHotel(page: Page, url: string, spot: Spot, title: string, place: string): string | null {
  const { line, price } = spot;
  let region = line.text;
  if (!line.cells) {
    const at = line.at + price;
    const back = page.text.slice(Math.max(0, at - 2500), at);
    const earlier = [...back.matchAll(/(?<![\d.,$€£₹])\d{1,3}(?:,\d{2,3})+(?![\d,])(?=[^\n]{0,40}(?:point|pts|bonvoy|honors|reward))/g)].at(-1);
    region = `${back.slice(earlier ? earlier.index + earlier[0].length : 0)} ${line.text.slice(price, price + 200)}`;
  }
  const city = cityNames(place);
  if (!says(`${page.title} ${url} ${title} ${region}`, city)) return `page isn't about ${placeName(place)}`;
  const have = new Set(words(region)), squashed = [...words(region)].join("");
  const cityWords = new Set(city.flatMap(words));
  const wanted = words(title).filter((w) => !GENERIC.has(w) && !cityWords.has(w));
  // Pages glue a name to its city ("Beachsingapore"), so long words may be inside another.
  const named = wanted.length ? wanted.every((w) => have.has(w) || (w.length >= 5 && squashed.includes(w))) : squashed.includes(words(title).join(""));
  return named ? null : "name isn't next to its price";
}

// ── One reported price ──────────────────────────────────────────────────────

/** "voco Orchard Singapore, an IHG Hotel" → "voco Orchard Singapore". */
const shortTitle = (s: string) => s
  .replace(/,?\s+an?\s+[\p{L}\s'’&-]*\b(?:hotel|collection|resort|property)s?\b.*$/iu, "")
  .replace(/,\s+(?:autograph|tribute|luxury|curio|tapestry|lxr|vignette|mgallery)\b.*$/i, "").trim() || s;

const RANGE: Record<PriceKind, [number, number]> = { flight: [500, 600000], hotel: [500, 500000] };
export const cleanText = (v: unknown, max: number) =>
  typeof v === "string" ? v.replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";

export function checkPrice(raw: unknown, where: Where, pages: Pages): { price: FoundPrice } | { reason: string } {
  if (!raw || typeof raw !== "object") return { reason: "not a price" };
  const r = raw as Record<string, unknown>;
  const flight = where.kind === "flight";
  const title = flight ? cleanText(r.title, 80) : shortTitle(cleanText(r.title, 80));
  const no = (why: string) => ({ reason: `${title || "unnamed"}: ${why}` });
  if (title.length < 2) return no("no name");
  if (typeof r.program !== "string" || !Object.hasOwn(PROGRAMS, r.program)) return no("programme not in the catalogue");
  const program = r.program as ProgramKey;
  if ((PROGRAMS[program].kind === "hotel") === flight) return no("wrong kind of programme");
  const style = r.style;
  if (style !== "economy" && style !== "luxury") return no("no style");
  const points = r.points;
  const [least, most] = RANGE[where.kind];
  if (typeof points !== "number" || !Number.isSafeInteger(points) || points < least || points > most) return no("points out of range");

  const url = typeof r.source_url === "string" ? r.source_url : "";
  const page = pages.get(pageKey(url) ?? "");
  if (!page) return no("page was never opened");
  const quote = cleanText(r.evidence, 400);
  if (plainText(quote).length < 6 || !/\p{L}{3}/u.test(plainText(quote))) return no("quoted only a number");
  const { spots, quoted } = findSpots(page, quote, points);
  if (!spots.length) return no(quoted ? `quoted words don't say ${points}` : "quoted words aren't on the page");

  const problem = (spot: Spot): string | null => {
    const near = nearby(spot);
    if (/\bestimate[ds]?\b/.test(near)) return "the page calls it an estimate";
    if (flight && /\b(?:return|round[- ]?trip|both ways|two[- ]way)\b/.test(near) && !/\bone[- ]way\b/.test(near)) return "price is for a return trip";
    return wrongProgram(page, spot, program, where.kind)
      ?? (flight ? wrongCabin(spot, plainText(quote), style) ?? wrongRoute(page, url, spot, where.place) : wrongHotel(page, url, spot, title, where.place));
  };
  const good = spots.find((s) => !problem(s));
  if (!good) return no(problem(spots[0])!);

  // Cash is a helpful extra: dropped, not fatal, when the same row doesn't say it.
  const near = nearby(good);
  const whole = typeof r.cash === "number" && Number.isFinite(r.cash) && r.cash >= 1 && r.cash < 1e7 ? Math.floor(r.cash) : null;
  const currency = whole == null ? null : currencyOn(near, whole);
  const stops = flight && Number.isInteger(r.stops) && Number(r.stops) >= 0 && Number(r.stops) <= 4 ? Number(r.stops) : null;
  return {
    price: {
      kind: where.kind, place: where.place, style, program, title,
      detail: flight ? flightDetail(style, stops, cleanText(r.via, 40)) : "",
      stops, points, cash: currency ? Math.round(r.cash as number) : null, currency, moves: pricesMove(program),
      source_url: url, source_title: page.title.slice(0, 160), evidence: near.slice(0, 400), checked_on: where.today,
    },
  };
}

function flightDetail(style: "economy" | "luxury", stops: number | null, via: string): string {
  const cabin = style === "luxury" ? "Business" : "Economy";
  if (stops === 0) return `${cabin}, nonstop`;
  if (via && /^\p{L}[\p{L}\p{M} .'’-]+$/u.test(via)) return `${cabin}, via ${via}`;
  return stops ? `${cabin}, ${stops} stop${stops > 1 ? "s" : ""}` : cabin;
}

/** Every price that passes, one per flight or hotel (the lowest quoted). */
export function checkPrices(raw: unknown, where: Where, pages: Pages): { prices: FoundPrice[]; rejected: string[] } {
  const list = raw && typeof raw === "object" && Array.isArray((raw as { prices?: unknown }).prices) ? (raw as { prices: unknown[] }).prices : [];
  const kept = new Map<string, FoundPrice>();
  const rejected: string[] = [];
  const city = where.kind === "hotel" ? placeName(where.place) : "";
  for (const item of list.slice(0, 40)) {
    const result = checkPrice(item, where, pages);
    if ("reason" in result) { rejected.push(result.reason); continue; }
    const key = priceKey(result.price, city);
    const old = kept.get(key);
    if (!old || result.price.points < old.points) kept.set(key, result.price);
  }
  // Business at or under economy means one was read from the wrong table.
  if (where.kind === "flight") {
    for (const program of new Set([...kept.values()].map((p) => p.program))) {
      const both = [...kept].filter(([, p]) => p.program === program);
      const [eco, biz] = ["economy", "luxury"].map((s) => both.find(([, p]) => p.style === s)?.[1].points);
      if (eco && biz && biz <= eco) {
        for (const [key] of both) kept.delete(key);
        rejected.push(`${PROGRAMS[program].name}: business came out no dearer than economy`);
      }
    }
  }
  return { prices: [...kept.values()], rejected };
}
