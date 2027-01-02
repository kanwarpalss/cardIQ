// Saved cards and airline/hotel accounts, turned into what the Points screens
// need: one row per card, one wallet to plan trips from. Pure: no screen, no
// network. A balance nobody saved stays null here, never zero.

import { programSources, type Member, type Person, type Source, type Wallet } from "@/lib/award-prices/plan";
import { isEstimate } from "@/lib/balances/statement-unlock";
import { CARD_REGISTRY } from "@/lib/cards/registry";
import { latestBalanceByCard, type LoyaltyRow } from "@/lib/perks";
import type { RedemptionsData } from "@/lib/redemptions-data";
import { istDay } from "@/lib/rewards/dates";
import { AXIS_TRANSFER_CUTOVER, transferSpecFor, type TransferSpec } from "@/lib/transfer-partners/cards";
import { pathsTo, type Path } from "@/lib/transfer-partners/math";
import { balanceOf, partnerAccounts, type PartnerExpiry } from "@/lib/transfer-partners/partner-holdings";
import type { ProgramKey } from "@/lib/transfer-partners/programs";
import { ALL_PROGRAMS, cardShort } from "./labels";

export type PointsCard = {
  id: string;
  product_key: string;
  last4: string;
  /** "Infinia", or "Infinia ••1234" when he has two. */
  name: string;
  /** "Papa" when the nickname says the card is someone else's. */
  owner: string | null;
  unit: string;
  balance: number | null;
  /** Worked out from monthly statements, not stated by the bank. */
  about?: boolean;
  as_of: string | null;
  expires_on: string | null;
  spec: TransferSpec | undefined;
};

/** Words that follow a dash in a nickname without naming a person. */
const NOT_A_PERSON = /\b(card|credit|bank|main|primary|old|new|personal|joint|mine|my|self|metal|premier|private|travel|burgundy|magnus|infinia|swiggy|emeralde|travelone|platinum|visa|mastercard|amex|rupay|diners)\b|\d/i;

/** Whose card it is, from its nickname ("Magnus Burgundy - Papa", "Papa’s
 *  Magnus"). He uses his family's cards too, so plans count them, but a bank
 *  only ever sends points to that person's own airline or hotel account. */
export function ownerOf(nickname: string | null): string | null {
  const text = nickname?.normalize("NFC").trim() ?? "";
  const name = /^([\p{L}][\p{L} .]{0,24}?)['’]s\b/u.exec(text)?.[1]
    ?? /\s[-–—]\s*([\p{L}][\p{L} .]{0,24})$/u.exec(text)?.[1]
    ?? /\(([\p{L}][\p{L} .]{0,24})\)$/u.exec(text)?.[1];
  return name && !NOT_A_PERSON.test(name) ? name.trim() : null;
}

const unitOf = (productKey: string) => (productKey.startsWith("axis_") ? "EDGE" : "points");

/** Every card that earns points to move, plus any with a balance saved. */
export function pointsCards(data: Pick<RedemptionsData, "cards" | "rewards">, now: Date): PointsCard[] {
  const latest = latestBalanceByCard(data.rewards);
  const rows = data.cards.map((c): PointsCard => {
    const b = latest.get(c.id);
    const balance = b == null ? null : Number(b.balance);
    return {
      id: c.id, product_key: c.product_key, last4: c.last4, name: cardShort(c.product_key), owner: ownerOf(c.nickname),
      unit: unitOf(c.product_key), balance: balance != null && Number.isFinite(balance) && balance >= 0 ? balance : null,
      ...(isEstimate(b?.notes) ? { about: true } : {}), as_of: b?.as_of ?? null, expires_on: b?.points_expire_on ?? null, spec: transferSpecFor(c.product_key, now),
    };
  }).filter((c) => c.balance != null || !c.spec?.none_reason);
  const twice = (c: PointsCard) => rows.filter((x) => x.product_key === c.product_key && x.owner === c.owner).length > 1;
  return rows.map((c) => (twice(c) ? { ...c, name: `${c.name} ••${c.last4}` } : c));
}

/** Cards that pay their reward as money off the bill, for the note that says
 *  why they aren't listed. */
export const cashbackCards = (data: Pick<RedemptionsData, "cards">) =>
  [...new Set(data.cards.filter((c) => {
    const spec = transferSpecFor(c.product_key);
    return spec?.none_reason && !spec.charges_only;
  }).map((c) => c.product_key))].map(cardShort);

/** "Magnus", "Asha’s HSBC Premier". */
export const cardFullName = (c: Pick<PointsCard, "name" | "owner">) => (c.owner ? `${c.owner}’s ${c.name}` : c.name);

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Everyone else whose cards or accounts are saved, each spelled one way. */
export function familyNames(cards: Pick<PointsCard, "owner">[], loyalty: Pick<LoyaltyRow, "owner">[]): string[] {
  const out: string[] = [];
  for (const { owner } of [...cards, ...loyalty]) {
    if (owner?.trim() && !out.some((n) => same(n, owner))) out.push(owner.trim());
  }
  return out;
}
const belongsTo = (who: Person) => (x: { owner?: string | null }) => (who == null ? !x.owner?.trim() : !!x.owner && same(x.owner, who));

/** `about`: cardIQ worked the date out, so the real one can be a little later. */
export type Batch = { on: string; amount: number | null; about?: boolean };
type Next = Partial<Record<ProgramKey, Batch>>;
export type PlanWallet = Omit<Wallet, "family"> & {
  /** The next points to expire in each programme, with how many when stated. */
  next: Next;
  family: (Member & { next: Next })[];
};
export const nextOf = (w: PlanWallet, who: Person, program: ProgramKey): Batch | undefined =>
  (who == null ? w : w.family.find((f) => f.owner === who))?.next[program];

/** The account a programme's plans use. One person's two accounts in one
 *  programme can't pool their miles, so it is the fuller one, never the sum. */
export function mainAccount(rows: LoyaltyRow[]): LoyaltyRow {
  return [...rows].sort((a, b) => (balanceOf(b) ?? -1) - (balanceOf(a) ?? -1))[0];
}

/** What expires next on one account: the email's own breakdown when there is
 *  one, else the date saved on the account. A date typed after that email wins. */
export function nextExpiry(program: ProgramKey, row: LoyaltyRow, expiries: PartnerExpiry[], today: string): Batch | null {
  // The emails are his own, so they say nothing about a family member's account.
  const mail = row.owner ? undefined : expiries.find((e) => e.program === program);
  // The saved date wins when it was known to be right after that email.
  const known = row.expiry_as_of ?? (row.source === "manual" ? istDay(new Date(row.updated_at)) : "");
  const savedLater = !!mail && !!row.points_expire_on && known > mail.asOf && !mail.batches.some((b) => b.on === row.points_expire_on);
  const batch = savedLater ? undefined : mail?.batches.find((b) => b.on >= today);
  if (batch) return batch;
  return row.points_expire_on ? { on: row.points_expire_on, amount: null, ...(row.expiry_worked_out ? { about: true } : {}) } : null;
}

const asSource = (c: PointsCard, spec: TransferSpec, family: string[]): Source => ({
  id: c.id, name: cardFullName(c), unit: c.unit, balance: c.balance, spec,
  ...(c.owner ? { owner: family.find((n) => same(n, c.owner!)) } : {}),
});

/** One person's airline and hotel accounts, as plans use them. */
function heldIn(rows: LoyaltyRow[], expiries: PartnerExpiry[], today: string) {
  const held: Wallet["held"] = {}, expires: NonNullable<Wallet["expires"]> = {}, next: Next = {};
  let hiltonStatus = false;
  for (const [program, accounts] of partnerAccounts(rows)) {
    const row = mainAccount(accounts);
    const balance = balanceOf(row);
    if (balance != null) held[program] = balance;
    const soon = nextExpiry(program, row, expiries, today);
    if (soon && soon.on >= today) { expires[program] = soon.on; next[program] = soon; }
    if (program === "hilton") hiltonStatus = /silver|gold|diamond/i.test(row.tier ?? "");
  }
  return { held, expires, next, hiltonStatus };
}

export function planWallet(data: Pick<RedemptionsData, "loyalty">, cards: PointsCard[], expiries: PartnerExpiry[], now: Date): PlanWallet {
  const today = istDay(now);
  // His own cards first, so a tie always spends his points.
  const earning = cards.filter((c) => c.spec?.partners.length).sort((a, b) => Number(!!a.owner) - Number(!!b.owner));
  const names = familyNames(earning, data.loyalty);
  const own = heldIn(data.loyalty.filter(belongsTo(null)), expiries, today);
  const family = names.map((owner) => ({ owner, ...heldIn(data.loyalty.filter(belongsTo(owner)), [], today) }));
  const partners = [...programSources(own.held, null, family.length > 0), ...family.flatMap((f) => programSources(f.held, f.owner))];
  const wallet: PlanWallet = {
    ...own, family, sources: [...earning.map((c) => asSource(c, c.spec!, names)), ...partners],
  };
  if (ratesChangeAhead(now) && earning.some((c) => c.product_key === "axis_magnus_burgundy")) {
    const then = new Date(AXIS_TRANSFER_CUTOVER);
    wallet.later = [...earning.map((c) => asSource(c, transferSpecFor(c.product_key, then)!, names)), ...partners];
  }
  return wallet;
}

/** True until Axis's announced rates start; after that they are just the rates. */
export const ratesChangeAhead = (now: Date) => now.getTime() < AXIS_TRANSFER_CUTOVER;

// ── The transfer map ────────────────────────────────────────────────────────

export type MapCard = { product_key: string; name: string; unit: string; balance: number | null; now: TransferSpec; later: TransferSpec };

/** One entry per kind of card: two of the same card reach the same partners. */
export function mapCards(cards: PointsCard[], now: Date): MapCard[] {
  const out = new Map<string, MapCard>();
  for (const c of [...cards].sort((a, b) => Number(!!a.owner) - Number(!!b.owner))) {
    if (!c.spec?.partners.length) continue;
    const seen = out.get(c.product_key);
    if (seen) {
      if (!c.owner && c.balance != null) seen.balance = (seen.balance ?? 0) + c.balance;
      continue;
    }
    out.set(c.product_key, {
      product_key: c.product_key, name: c.owner ? cardFullName({ name: cardShort(c.product_key), owner: c.owner }) : cardShort(c.product_key),
      unit: c.unit, balance: c.balance, now: c.spec,
      later: ratesChangeAhead(now) ? transferSpecFor(c.product_key, new Date(AXIS_TRANSFER_CUTOVER))! : c.spec,
    });
  }
  return [...out.values()];
}

/** The best way from a card into a partner. Going through Marriott turns three
 *  points into one mile, so it's shown as Marriott's own row, never as a card's. */
export function bestWay(spec: TransferSpec, target: ProgramKey): Path | null {
  return pathsTo(spec, target).find((p) => !p.hops.slice(0, -1).some((h) => h.program === "marriott")) ?? null;
}

export const keeps = (p: Path) => p.hops.reduce((x, h) => (x * h.ratio.to) / h.ratio.from, 1);

export type Reach = { program: ProgramKey; way: Path };

/** Every partner a card reaches, most generous first, and the ones it doesn't. */
export function reachOf(spec: TransferSpec): { reached: Reach[]; missed: ProgramKey[] } {
  const reached: Reach[] = [], missed: ProgramKey[] = [];
  for (const program of ALL_PROGRAMS) {
    const way = bestWay(spec, program);
    if (way) reached.push({ program, way }); else missed.push(program);
  }
  return { reached: reached.sort((a, b) => keeps(b.way) - keeps(a.way) || a.way.hops.length - b.way.hops.length), missed };
}

/** The programme his Magnus feeds most often, priced now and after the change:
 *  the example Deals leads with until the new rates start. */
export const RATE_CHANGE_EXAMPLE = { program: "krisflyer" as ProgramKey, units: 45000 };
