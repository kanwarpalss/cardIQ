// How the Points screens name things. One home, so a programme, card or amount
// is never called two different things on two tabs.

import { CARD_REGISTRY } from "@/lib/cards/registry";
import { fmtINR } from "@/lib/format";
import type { Hop } from "@/lib/transfer-partners/math";
import { groupOf, PROGRAMS, type Alliance, type ProgramKey } from "@/lib/transfer-partners/programs";

export type Group = Alliance | "hotel";

const SHORT: Record<ProgramKey, string> = {
  krisflyer: "KrisFlyer", aeroplan: "Aeroplan", united: "United", turkish: "Turkish", miles_and_more: "Miles & More",
  air_india: "Maharaja Club", thai: "Thai", eva: "EVA Air", ethiopian: "Ethiopian", lifemiles: "LifeMiles",
  qatar_avios: "Qatar", ba_avios: "British Airways", iberia: "Iberia", finnair: "Finnair", asia_miles: "Asia Miles",
  jal: "JAL", qantas: "Qantas", aadvantage: "American", flying_blue: "Flying Blue", lotusmiles: "Vietnam",
  virgin: "Virgin Atlantic", etihad: "Etihad", airasia: "AirAsia", hainan: "Hainan", spicejet: "SpiceJet", indigo: "IndiGo",
  accor: "Accor", marriott: "Marriott", hilton: "Hilton", ihg: "IHG", wyndham: "Wyndham", radisson: "Radisson",
  shangri_la: "Shangri-La", club_itc: "Club ITC", orchid: "Orchid", postcard: "Postcard",
};
export const progName = (k: ProgramKey) => SHORT[k];
export const progGroup = (k: ProgramKey): Group => groupOf(PROGRAMS[k]);
export const progUnit = (k: ProgramKey) => PROGRAMS[k].unit;
export const isHotel = (k: ProgramKey) => PROGRAMS[k].kind === "hotel";
export const ALL_PROGRAMS = Object.keys(PROGRAMS) as ProgramKey[];

const CARD_SHORT: Record<string, string> = {
  axis_magnus_burgundy: "Magnus",
  hdfc_infinia: "Infinia",
  hdfc_swiggy: "Swiggy",
  icici_emeralde_private_metal: "Emeralde Private",
  hsbc_premier: "HSBC Premier",
  hsbc_travelone: "HSBC TravelOne",
  amex_platinum_travel: "Platinum Travel",
};
export const cardShort = (productKey: string) => CARD_SHORT[productKey] ?? CARD_REGISTRY[productKey]?.display_name ?? productKey;

/** "EDGE" next to a number, "EDGE points" inside a sentence. */
export const inWords = (unit: string) => (unit === "EDGE" ? "EDGE points" : unit);

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** One ratio for a whole chain: Infinia to Finnair to British Airways is 1:1. */
export function chainRatio(hops: Pick<Hop, "ratio">[]): { from: number; to: number; text: string } {
  const from = hops.reduce((x, h) => x * h.ratio.from, 1), to = hops.reduce((x, h) => x * h.ratio.to, 1);
  const d = gcd(from, to) || 1;
  return { from: from / d, to: to / d, text: `${from / d}:${to / d}` };
}

/** A price in the currency its source states: ₹6,000, US$394, AED 500. */
export function fmtMoney(amount: number, currency: string | null): string {
  if (!currency || currency === "INR") return fmtINR(amount);
  try {
    return new Intl.NumberFormat("en-GB", { style: "currency", currency, maximumFractionDigits: 0 }).format(amount);
  } catch {
    return `${Math.round(amount).toLocaleString("en-IN")} ${currency}`; // not a currency code this browser knows
  }
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "British Airways, Iberia and Qatar". */
export function listOf(items: string[]): string {
  return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** "Business, nonstop" read inside a sentence: only a real name keeps its capital. */
export const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

export function hostOf(url: string): string | null {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return null; }
}
