import { createHash } from "node:crypto";
import { stripHtml } from "../gmail/strip";
import { rulesDue } from "./dates";
import type { RuleCheck } from "./types";
import { CARD_REGISTRY } from "../cards/registry";

/** Official pages only. Checked again every six days, failed attempts retry hourly. */
export const OFFICIAL_RULES = [
  { key: "accor", name: "Accor ALL", url: "https://all.accor.com/a/en/loyalty-program/legal/terms-and-conditions.html", marker: /Reward points/i },
  { key: "marriott", name: "Marriott Bonvoy", url: "https://www.marriott.com/loyalty/terms/default.mi", marker: /Qualifying Activity/i },
  { key: "hilton", name: "Hilton Honors", url: "https://www.hilton.com/en/hilton-honors/terms/", marker: /Hilton Honors/i },
  { key: "krisflyer", name: "Singapore KrisFlyer", url: "https://www.singaporeair.com/en_UK/gb/ppsclub-krisflyer/termsconditions-kf/", marker: /KrisFlyer miles/i },
  { key: "qatar_avios", name: "Qatar Privilege Club", url: "https://www.qatarairways.com/en/Privilege-Club/terms-and-conditions.html", marker: /Avios Expiry Date/i },
  { key: "club_itc", name: "Club ITC", url: "https://www.itchotels.com/in/en/clubitc/terms", marker: /Green Points/i },
  { key: "aeroplan", name: "Air Canada Aeroplan", url: "https://www.aircanada.com/ca/en/aco/home/aeroplan/legal/terms-and-conditions.html", marker: /Account Inactivity/i },
  { key: "air_india", name: "Air India Maharaja Club", url: "https://www.airindia.com/in/en/maharaja-club/terms-conditions.html", marker: /Maharaja Points/i },
  { key: "indigo", name: "IndiGo BluChip", url: "https://www.goindigo.in/loyalty/terms-and-conditions.html", marker: /BluChip/i },
  { key: "xplr_pass", name: "The North Face XPLR Pass", url: "https://www.thenorthface.com/en-us/xplr-pass/terms", marker: /XPLR Pass/i },
] as const;
export type OfficialRule = { key: string; name: string; url: string; marker: RegExp };

/** Programmes whose own site refuses automated reading (JAL answers 403 to every
 *  page, 28 Dec 2026). A person checks these; after RECHECK_DAYS the daily run
 *  reports them as a problem again, so an old reading can't pass as current. */
export const HAND_CHECKED_RULES = [
  { key: "jal", name: "JAL Mileage Bank", url: "https://www.jal.co.jp/jp/en/jmb/validity/", checked_on: "2026-12-28",
    rule: "Miles last until the end of the 36th month after the month you earned them. Activity does not extend them." },
] as const;
export const RECHECK_DAYS = 180;

/** What the daily run should say about a programme with no readable rules page. */
export function handCheckedRule(key: string | null, now: Date): { ok: boolean; message: string } | null {
  const rule = HAND_CHECKED_RULES.find((r) => r.key === key);
  if (!rule) return null;
  const age = Math.floor((now.getTime() - Date.parse(`${rule.checked_on}T00:00:00Z`)) / 86400000);
  return age <= RECHECK_DAYS
    ? { ok: true, message: `${rule.rule} Its site blocks automatic checks; read by hand on ${rule.checked_on}.` }
    : { ok: false, message: `rules last read by hand on ${rule.checked_on} and need another look: ${rule.url}` };
}

export function officialCardRules(productKeys: string[]): OfficialRule[] {
  return [...new Set(productKeys)].flatMap((key) => {
    const card = CARD_REGISTRY[key];
    const current: Record<string, string> = {
      axis_magnus_burgundy: "https://www.axis.bank.in/cards/credit-card/axis-bank-magnus-credit-card/more-benefits",
      hdfc_swiggy: "https://www.hdfc.bank.in/credit-cards/swiggy-hdfc-bank-credit-card",
    };
    const url = current[key] ?? card?.sources.retention ?? card?.sources.points;
    return url ? [{ key: `card:${key}`, name: card.display_name, url, marker: /reward|points|cashback/i }] : [];
  });
}

/** Hash policy paragraphs, not rotating navigation, prices or marketing banners. */
export function ruleExcerpt(html: string, marker: RegExp): string {
  const text = stripHtml(html.replace(/<(nav|header|footer)\b[^>]*>[\s\S]*?<\/\1>/gi, " "));
  if (!marker.test(text) || text.length < 300 ||
      /verify (?:that )?you are human|checking your browser|access denied|captcha|incapsula incident/i.test(text)) {
    throw new Error("Official page is blocked or contains no readable programme rules");
  }
  const paragraphs = text.match(/[^.!?]*(?:expir\w*|inactiv\w*|validity|qualifying activity|effective date|tier status|transfer|conversion|reward points|cashback)[^.!?]*[.!?]?/gi) ?? [];
  const excerpt = [...new Set(paragraphs.map((p) => p.trim()).filter((p) => p.length > 35))].join("\n");
  if (excerpt.length < 120) throw new Error("Official page did not expose enough expiry/status rules to compare");
  return excerpt;
}

export async function checkOfficialRule(rule: OfficialRule, previous: RuleCheck | undefined, now: Date,
  fetcher: typeof fetch = fetch): Promise<RuleCheck> {
  const base: RuleCheck = { key: rule.key, name: rule.name, url: rule.url, attempted_at: now.toISOString(),
    checked_at: previous?.checked_at ?? null, hash: previous?.hash ?? null,
    excerpt: previous?.excerpt ?? "", previous_excerpt: previous?.previous_excerpt,
    changed_at: previous?.changed_at, error: null };
  try {
    const res = await fetcher(rule.url, { signal: AbortSignal.timeout(25000), redirect: "follow",
      headers: { "User-Agent": "Mozilla/5.0 (cardIQ personal programme rule monitor)", Accept: "text/html" } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const html = /application\/pdf/i.test(res.headers.get("content-type") ?? "") || /\.pdf(?:\?|$)/i.test(rule.url)
      ? await (await import("../gmail/pdf")).extractPdfText(new Uint8Array(await res.arrayBuffer()))
      : await res.text();
    if (html.length > 3_000_000) throw new Error("Official page is unexpectedly large");
    const excerpt = ruleExcerpt(html, rule.marker);
    const hash = createHash("sha256").update(excerpt).digest("hex");
    const changed = !!previous?.hash && previous.hash !== hash;
    return { ...base, checked_at: now.toISOString(), hash, excerpt: excerpt.slice(0, 18000),
      ...(changed ? { changed_at: now.toISOString(), previous_excerpt: previous!.excerpt } : {}) };
  } catch (e) {
    return { ...base, error: (e as Error).message.slice(0, 220) };
  }
}

export async function refreshOfficialRules(previous: RuleCheck[], keys: string[], now: Date,
  force = false, fetcher: typeof fetch = fetch, extra: OfficialRule[] = []): Promise<RuleCheck[]> {
  const out = new Map(previous.map((r) => [r.key, r]));
  // Sequential requests are intentional: a weekly check must not hammer an issuer.
  for (const rule of [...OFFICIAL_RULES.filter((r) => keys.includes(r.key)), ...extra]) {
    const old = out.get(rule.key);
    if (force || old?.error || rulesDue(old?.checked_at ?? null, now)) out.set(rule.key, await checkOfficialRule(rule, old, now, fetcher));
  }
  return [...out.values()];
}
