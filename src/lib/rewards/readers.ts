import { LOYALTY_READERS, parseDayMonthYear } from "../balances/loyalty-emails";
import { stripHtml } from "../gmail/strip";
import { PROGRAMS } from "../transfer-partners/programs";
import { validDay, istDay } from "./dates";
import type { RewardReading, RewardSource } from "./types";

export function senderAddress(from: string): string | null {
  // IMAP envelopes use "Name address"; normalized full messages use "Name <address>".
  // Anchor to the final mailbox, so an address embedded in a display name cannot win.
  const m = /<([^<>\s]+@[^<>\s]+)>\s*$/.exec(from) ?? /(?:^|\s)([^<>\s]+@[^<>\s]+)\s*$/.exec(from.trim());
  return m?.[1].toLowerCase() ?? null;
}
export function fromDomain(from: string, domain: string): boolean {
  const addr = senderAddress(from);
  const host = addr?.split("@")[1];
  return !!host && (host === domain || host.endsWith(`.${domain}`));
}

export const REWARD_MIME_BOUNDARY = "\u241e";
/** Preserve both alternatives: a marketing HTML part can omit the personal plain footer. */
export function rewardBody(text: string, html: string): string {
  const usable = text.trim() && !/^(undefined|null)$/i.test(text.trim()) ? text : "";
  const expanded = html.replace(/<img\b[^>]*\balt\s*=\s*(["'])([\s\S]*?)\1[^>]*>/gi, " $2 ");
  const rich = stripHtml(expanded);
  const clean = (body: string) => body.replace(/https?:\/\/[^\s<>]+/gi, " ").replace(/&#(\d+);/g, (_, n: string) => {
    const code = Number(n);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
  }).replace(/&[a-z]+;/gi, " ").replace(/[\u200b-\u200f\u00ad\u034f\ufeff]/g, "").replace(/\s+/g, " ").trim();
  return [...new Set([...usable.split(REWARD_MIME_BOUNDARY), rich].map(clean).filter(Boolean))].join(REWARD_MIME_BOUNDARY);
}

/** Whole points only; valid international or Indian separators, no truncation/rounding. */
export function wholePoints(raw: string): number | null {
  const s = raw.trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.0{1,2})?$/.test(s)) return null;
  const n = Number(s.replace(/,/g, ""));
  return Number.isSafeInteger(n) && n >= 0 && n < 1e9 ? n : null;
}

export const REWARD_PROGRAM_SENDERS = [
  { key: "hilton", domain: "hilton.com" },
  { key: "krisflyer", domain: "singaporeair.com" },
  { key: "qatar_avios", domain: "qatarairways.com" },
  { key: "club_itc", domain: "itc-hotels.net" },
  { key: "marriott", domain: "email-marriott.com" },
  { key: "accor", domain: "mail.all.com" },
  { key: "aeroplan", domain: "aircanada.com" },
  { key: "air_india", domain: "airindia.com" },
] as const;

function endOfMonth(month: string, year: string): string | null {
  const first = parseDayMonthYear(`1 ${month} ${year}`);
  if (!first) return null;
  const d = new Date(`${first}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1, 0);
  return d.toISOString().slice(0, 10);
}

export function readRewardEmail(from: string, text: string, source: RewardSource): RewardReading | null {
  const parts = text.split(REWARD_MIME_BOUNDARY).map((part) => readRewardPart(from, part, source)).filter((r): r is RewardReading => !!r);
  if (!parts.length) return null;
  const balance = parts.find((r) => r.balance != null) ?? parts[0];
  if (parts.some((r) => r.balance != null && balance.balance != null && (r.balance !== balance.balance || r.as_of !== balance.as_of))) {
    throw new Error("Conflicting balance evidence across email alternatives");
  }
  const expiries = [...new Set(parts.map((r) => r.expires_on).filter(Boolean))];
  if (expiries.length > 1) throw new Error("Conflicting expiry evidence across email alternatives");
  const batches = new Map<string, { on: string; amount: number }>();
  for (const r of parts) for (const b of r.batches ?? []) {
    if (batches.has(b.on) && batches.get(b.on)!.amount !== b.amount) throw new Error("Conflicting expiry batches across email alternatives");
    batches.set(b.on, b);
  }
  const tier = parts.find((r) => r.tier);
  return { ...balance, tier: tier?.tier, tier_as_of: tier?.tier_as_of ?? tier?.as_of, ...(expiries[0] ? { expires_on: expiries[0] } : {}),
    ...(batches.size ? { batches: [...batches.values()] } : {}) };
}

function readRewardPart(from: string, text: string, source: RewardSource): RewardReading | null {
  if (!Number.isFinite(Date.parse(source.at))) return null;
  const received = istDay(new Date(source.at));
  const t = text.replace(/\s+/g, " ");
  const program = REWARD_PROGRAM_SENDERS.find((p) => fromDomain(from, p.domain))?.key;
  if (program) {
    const old = LOYALTY_READERS.find((r) => r.program === program)?.read(t, source.at);
    let reading: RewardReading | null = old ? { ...old, tier: old.tier ?? undefined, source } : null;
    if (program === "hilton") {
      const m = /\bMember\s+#\s*\d+[^\d]{0,12}([\d,.]+)\s+Points\b/i.exec(t);
      const n = m && wholePoints(m[1]);
      if (n == null) return null;
      reading = { program, balance: n, as_of: received, tier: old?.tier ?? undefined, source };
      // "Thank you for your recent stay on 05-03-2026 at …", day first, sent once the points are in.
      const stay = /\brecent stay on (\d{2})-(\d{2})-(\d{4})\b/i.exec(source.title);
      const day = stay && `${stay[3]}-${stay[2]}-${stay[1]}`;
      if (day && validDay(day) && day <= received) reading.activity_on = day;
    }
    if (program === "qatar_avios") {
      const m = /Your Avios\s+([\d,.]+)(?=\s|$)/i.exec(t);
      if (!m || wholePoints(m[1]) == null || !reading) return null;
      const on = /Avios expiry date\s+(?:Qpoints\s+Qcredits\s+)?(\d{1,2}\s+[a-z]+\s+\d{4})/i.exec(t)?.[1];
      const expiry = on && parseDayMonthYear(on);
      if (expiry) reading.expires_on = expiry;
    }
    if (program === "krisflyer") {
      const m = /ACCOUNT SUMMARY\s*AS OF\s+(\d{4}-\d{2}-\d{2}|\d{1,2}\s+[a-z]+\s+\d{4})\s*([\d,.]+)\s*CURRENT KRISFLYER MILES/i.exec(t);
      const balance = m ? wholePoints(m[2]) : null;
      const asOf = m ? validDay(m[1]) ? m[1] : parseDayMonthYear(m[1]) : null;
      if (balance == null || !asOf) return null;
      reading = { program, balance, as_of: asOf, source };
      const tier = /Tier Status\s*:\s*(Solitaire PPS Club|PPS Club|KrisFlyer Elite Gold|KrisFlyer Elite Silver|KrisFlyer)\b/i.exec(t)?.[1];
      if (tier) { reading.tier = tier; reading.tier_as_of = received; }
      const blocks = [...t.matchAll(/\b([\d,.]+)\s+in\s+([a-z]{3,9})\s+(\d{4})\b/gi)];
      const batches = blocks.map((m) => {
        const on = endOfMonth(m[2], m[3]), amount = wholePoints(m[1]);
        if (!on || amount == null) throw new Error("Unreadable KrisFlyer expiry batch");
        return { on, amount };
      });
      const unique = new Map(batches.map((b) => [b.on, b]));
      if (batches.some((b) => unique.get(b.on)?.amount !== b.amount) ||
          [...unique.values()].reduce((n, b) => n + b.amount, 0) > reading.balance!) return null;
      reading.batches = [...unique.values()];
    }
    if (program === "club_itc" && reading) {
      const m = /CLOSING BALANCE\s+([\d,.]+)\s+([\d,.]+)\s+([\d,.]+)\s+([\d,.]+)/i.exec(t);
      const n = m?.slice(1).map(wholePoints);
      if (!n || n.some((x) => x == null) || n[0]! + n[1]! - n[2]! !== n[3]) return null;
      reading.balance = n[3]!;
    }
    if (program === "marriott") {
      const m = /\b(Silver Elite|Gold Elite|Platinum Elite|Titanium Elite|Ambassador Elite|Member)\s+([\d,.]+)\s+points\b/i.exec(t);
      const balance = m ? wholePoints(m[2]) : null;
      if (balance != null) reading = { program, as_of: received, balance, tier: m![1], source };
    }
    if (program === "accor") {
      const m = /Your\s+([\d,.]+)\s+Reward points will expire/i.exec(t) ??
        /My ALL account.{0,220}?\b([\d,.]+)\s+Reward points\b/i.exec(t);
      const balance = m ? wholePoints(m[1]) : null;
      // A personalized account footer or explicit expiry notice is required.
      if (balance != null && /My ALL account|your\s+[\d,.]+\s+Reward points will expire/i.test(t)) {
        reading = { program, as_of: received, balance, source };
        const on = /(?:Reward points\s+will expire on)\s+(\d{1,2}\s+[a-z]+\s+\d{4})/i.exec(t)?.[1];
        const expiry = on && parseDayMonthYear(on);
        if (expiry) reading.expires_on = expiry;
        const footer = /My ALL account.{0,220}?\b[\d,.]+\s+Reward points\b/i.exec(t);
        const tier = footer ? /\b(Classic|Silver|Gold|Platinum|Diamond)\b/.exec(t.slice(footer.index, footer.index + footer[0].length + 120))?.[1] : undefined;
        if (tier) reading.tier = tier;
      }
    }
    if (program === "aeroplan") {
      const m = /\b([\d,.]+)\s+pts\s*\+/i.exec(t);
      const balance = m ? wholePoints(m[1]) : null;
      if (balance != null) reading = { program, balance, as_of: received, source };
    }
    if (program === "air_india") {
      const m = /(?:Maharaja Points Balance|Available Maharaja Points|Points Balance)\s*:?\s*([\d,.]+)/i.exec(t);
      const balance = m ? wholePoints(m[1]) : null;
      const tier = /Maharaja Club Tier\s*:\s*(Red|Silver|Gold|Platinum)\b/i.exec(t)?.[1];
      if (balance != null || tier) reading = { program, balance, as_of: received, tier, source };
      const legacy = /Flying Returns Monthly Statement as on\s+(\d{1,2})\s*(?:st|nd|rd|th)?\s+([a-z]+)\s+(\d{4})\.?\s+([\d,.]+)\s+Redeemable Points Balance/i.exec(t);
      if (legacy) {
        const asOf = parseDayMonthYear(`${legacy[1]} ${legacy[2]} ${legacy[3]}`), n = wholePoints(legacy[4]);
        if (asOf && n != null) reading = { program, balance: n, as_of: asOf, source };
      }
    }
    if (reading && (reading.as_of > received || !validDay(reading.as_of))) return null;
    return reading;
  }
  if (fromDomain(from, "axis.bank.in") || fromDomain(from, "axisbank.com")) {
    const tail = /Customer ID\s+[X*]*(\d{4})(?!\d)/i.exec(t)?.[1];
    const m = /Total Points Spent\s+Total Points Balance\s+.{0,200}?\b(\d{2})-(\d{2})-(\d{4})\s+\d{2}:\d{2}:\d{2}\s+([\d,.]+)\s+([\d,.]+)(?=\s|$)/i.exec(t);
    const balance = m ? wholePoints(m[5]) : null;
    const asOf = m ? `${m[3]}-${m[2]}-${m[1]}` : "";
    if (tail && balance != null && validDay(asOf) && asOf <= received) {
      return { program: "axis_edge", balance, as_of: asOf, account_tail: tail, source };
    }
  }
  return null;
}

export const programName = (key: string) => PROGRAMS[key as keyof typeof PROGRAMS]?.name ?? (key === "axis_edge" ? "Axis EDGE Rewards" : key);
