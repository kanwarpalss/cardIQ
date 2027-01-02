// "Can I buy more vouchers?": pure maths, no I/O.
//
// A card pays bonus points on portal purchases until a monthly limit. This
// turns card charges into bonus points per calendar month (India time), and the
// points left into rupees that would still earn the full rate.
//
// Every doubt is settled against KP buying too much: a refund frees room only
// in the month of the purchase it reverses, and rupees round down to whole
// steps. A refund with no matching purchase frees nothing and is reported.

import type { LimitPeriod, NoBonusBrands, PurchaseKind, VoucherLimitSpec } from "./rules";
import { istDay } from "../rewards/dates";
import { voucherKey } from "../voucher-repeats";

export type PortalTxn = {
  id: string;
  amount_inr: number;
  txn_at: string;
  txn_type: "debit" | "credit";
  /** The bank's own words for the charge; see chargeDescriptor(). */
  descriptor: string;
  /** Statement lines carry a day but no real time. */
  day_only: boolean;
};

/** An iShop confirmation email, which says what a bare "iShop" charge bought. */
export type PortalBooking = { id: string; ref: string; what: string; ordered_at: string; amount: number | null };

/** Vouchers a charge bought: linked to the charge, or listed in its booking email. */
export type IssuedVoucher = {
  id?: string; txn_id: string | null; gmail_message_id: string; brand: string; brand_key?: string;
  face_value: number; code: string | null;
};

export type LimitCharge = {
  id: string;
  /** Purchase day in India, YYYY-MM-DD. */
  day: string;
  at: string;
  kind: PurchaseKind;
  label: string;
  /** Brands bought, when known: "Starbucks, Uber". */
  detail: string | null;
  /** The canonical wallet rows for this purchase. Codes stay on the server. */
  issuedVoucherIds?: string[];
  voucherCount?: number | null;
  times: number;
  amount: number;
  refunded: number;
  base: number;
  /** Bonus points before any limit. */
  bonus: number;
  /** Why this earned less than the usual bonus. */
  note: string | null;
};

export type LooseRefund = { id: string; day: string; label: string; amount: number };

const paise = (rupees: number) => Math.round(rupees * 100);
const DAY = 86_400_000;
const MINUTE = 60_000;
const REFUND_WINDOW_DAYS = 120;
/** A charge follows its iShop order within minutes; the hour absorbs slow alerts. */
const BOOKING_WINDOW_MIN = 60;

export const monthOf = (day: string) => day.slice(0, 7);

export function addMonths(month: string, by: number): string {
  const [year, m] = month.split("-").map(Number);
  return new Date(Date.UTC(year, m - 1 + by, 1)).toISOString().slice(0, 7);
}

/** Whole ₹150 or ₹200 steps in an amount; part steps earn nothing. */
function steps(spec: VoucherLimitSpec, rupees: number): number {
  if (!Number.isFinite(rupees) || rupees <= 0) return 0;
  return Math.floor(paise(rupees) / (spec.unit * 100));
}

const bonusPerStep = (spec: VoucherLimitSpec, times: number) => spec.base * (times - 1);

/** The rules in force that month, or null before the first month we know. */
export function periodFor(spec: VoucherLimitSpec, month: string): LimitPeriod | null {
  return [...spec.periods].filter(p => p.from <= month).sort((a, b) => b.from.localeCompare(a.from))[0] ?? null;
}

/** The brands earning no bonus on this day (YYYY-MM-DD): the newest list that had started. */
export function noBonusBrands(spec: VoucherLimitSpec, day: string): NoBonusBrands | undefined {
  return spec.noBonusBrands?.filter(list => list.from <= day).sort((a, b) => b.from.localeCompare(a.from))[0];
}

/** Whole-word start, so "MULTI SHOP" is not "I SHOP". */
function saysPortal(spec: VoucherLimitSpec, text: string): boolean {
  return spec.words.some(word => new RegExp(`(?:^|[^a-z0-9])${word}`).test(text));
}

/**
 * The bank's text for a charge, if it went through this card's portal.
 *
 * The saved merchant name is not enough: "MYNTRA VIA SMARTBUY" is stored as
 * plain "Myntra". The whole email is too much: footers advertise the portal. So
 * read only the words the bank prints as the payee, then the saved name.
 */
export function chargeDescriptor(spec: VoucherLimitSpec, rawBody: string | null, merchant: string | null): string | null {
  const body = (rawBody ?? "").replace(/\s+/g, " ");
  const found = [
    /^\s*\d{4}-\d{2}-\d{2} \| ([^|]+)/.exec(body)?.[1], // a line added from a statement
    /\btowards (.{2,60}?) on \d/i.exec(body)?.[1],
    /\bat (.{2,60}?) on \d/i.exec(body)?.[1],
    /\bInfo: ?(.{2,60}?)\. /i.exec(body)?.[1],
    merchant,
  ];
  for (const text of found) {
    const clean = text?.trim().toLowerCase();
    if (clean && saysPortal(spec, clean)) return clean;
  }
  return null;
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** iShop's own confirmation. Support replies quote the same text, so only the
 *  address that issues bookings counts. */
export function parseIshopBooking(mail: { id: string; from: string; subject: string; body: string }): PortalBooking | null {
  if (!/(?:^|<)\s*donotreply@ishoprewards\.com\s*>?\s*$/i.test(mail.from)) return null;
  const head = /^\s*Your (.{3,40}?) Booking with iShop is Successful(?:.*?Order Reference Number\s+([A-Z0-9]+))?/i.exec(mail.subject);
  const body = mail.body.replace(/\s+/g, " ");
  const at = /Order Date (\d{1,2}) ([A-Za-z]+) (\d{4}) (\d{2}):(\d{2}):(\d{2})/i.exec(body);
  const month = at ? MONTHS.indexOf(at[2].toLowerCase()) : -1;
  if (!head || !at || month < 0) return null;
  const time = Date.parse(`${at[3]}-${String(month + 1).padStart(2, "0")}-${at[1].padStart(2, "0")}T${at[4]}:${at[5]}:${at[6]}+05:30`);
  if (!Number.isFinite(time)) return null;
  const paid = /Amount Paid (?:&#8377;|₹|INR|Rs\.?)? ?([\d,]+(?:\.\d{1,2})?)/i.exec(body)?.[1];
  return {
    id: mail.id, ref: head[2] ?? mail.id, what: `${head[1]} booking`.toLowerCase(),
    ordered_at: new Date(time).toISOString(), amount: paid ? Number(paid.replace(/,/g, "")) : null,
  };
}

/** One booking per charge. An equal amount beats a closer time, because part of
 *  a flight can be paid in points and then the amounts differ. */
export function pairBookings(purchases: PortalTxn[], bookings: PortalBooking[]): Map<string, PortalBooking> {
  // iShop sometimes sends the same confirmation twice; keep the first.
  const unique = [...new Map([...bookings].reverse().map(b => [b.ref, b])).values()];
  const pairs: { txn: PortalTxn; booking: PortalBooking; same: boolean; gap: number }[] = [];
  for (const txn of purchases) for (const booking of unique) {
    const same = booking.amount !== null && paise(booking.amount) === paise(txn.amount_inr);
    const gap = Date.parse(txn.txn_at) - Date.parse(booking.ordered_at);
    if (txn.day_only) {
      if (same && istDay(new Date(txn.txn_at)) === istDay(new Date(booking.ordered_at))) pairs.push({ txn, booking, same, gap: 0 });
    } else if (gap >= -5 * MINUTE && gap <= BOOKING_WINDOW_MIN * MINUTE) pairs.push({ txn, booking, same, gap: Math.abs(gap) });
  }
  pairs.sort((a, b) => Number(b.same) - Number(a.same) || a.gap - b.gap || a.txn.id.localeCompare(b.txn.id));
  const out = new Map<string, PortalBooking>();
  const taken = new Set<string>();
  for (const { txn, booking } of pairs) {
    if (out.has(txn.id) || taken.has(booking.ref)) continue;
    out.set(txn.id, booking);
    taken.add(booking.ref);
  }
  return out;
}

function brandsOf(vouchers: IssuedVoucher[]): string | null {
  const names = [...new Set(vouchers.map(v => v.brand.replace(/\s+(?:gift voucher|gift card|voucher)$/i, "").trim()))];
  return names.length ? names.join(", ") : null;
}

/** Turn one card's portal charges into what each earned. */
export function buildLimitCharges(
  spec: VoucherLimitSpec, txns: PortalTxn[], bookings: PortalBooking[] = [], vouchers: IssuedVoucher[] = [],
  pairedBookings?: ReadonlyMap<string, PortalBooking>,
): { charges: LimitCharge[]; looseRefunds: LooseRefund[] } {
  const usable = txns.filter(t => Number.isFinite(t.amount_inr) && t.amount_inr > 0 && Number.isFinite(Date.parse(t.txn_at)));
  const purchases = usable.filter(t => t.txn_type === "debit")
    .sort((a, b) => a.txn_at.localeCompare(b.txn_at) || a.id.localeCompare(b.id));
  // Another card's iShop order placed the same minute must not relabel this one.
  const booked = pairedBookings ?? (spec.ishopEmails ? pairBookings(purchases, bookings) : new Map<string, PortalBooking>());
  // A resent confirmation has its own email but the same order reference.
  const sameOrder = new Map<string, Set<string>>();
  for (const b of bookings) sameOrder.set(b.ref, (sameOrder.get(b.ref) ?? new Set()).add(b.id));
  const ruleFor = (text: string) => spec.earns.find(rule => rule.match.test(text))!;

  const rows = purchases.map(txn => {
    const booking = booked.get(txn.id);
    const emails = booking && sameOrder.get(booking.ref);
    // The same code can sit in two emails; count each voucher once.
    const bought = [...new Map(vouchers
      .filter(v => v.txn_id === txn.id || !pairedBookings && emails?.has(v.gmail_message_id))
      .map((v, i) => [voucherKey({ ...v, brand_key: v.brand_key || v.brand }) ?? `#${i}`, v])).values()];
    const found = ruleFor(booking?.what ?? txn.descriptor);
    const rule = spec.ishopEmails && !booking && found.kind === "other" && bought.length
      ? ruleFor("shopping voucher") : found;
    return { txn, bought, rule, day: istDay(new Date(txn.txn_at)), refunded: 0 };
  });

  const looseRefunds: LooseRefund[] = [];
  const refunds = usable.filter(t => t.txn_type === "credit").sort((a, b) => a.txn_at.localeCompare(b.txn_at) || a.id.localeCompare(b.id));
  for (const refund of refunds) {
    const rule = ruleFor(refund.descriptor);
    const day = istDay(new Date(refund.txn_at));
    const owed = paise(refund.amount_inr);
    const open = rows.filter(row => {
      const age = (Date.parse(day) - Date.parse(row.day)) / DAY;
      // A bare iShop refund doesn't say what it was for, so any iShop purchase fits.
      return (rule.kind === "other" || row.rule.label === rule.label) && age >= 0 && age <= REFUND_WINDOW_DAYS
        && paise(row.txn.amount_inr) - row.refunded >= owed;
    });
    // A full refund of one purchase first, then the most recent purchase.
    const match = open.filter(row => paise(row.txn.amount_inr) === owed).at(-1) ?? open.at(-1);
    if (match) match.refunded += owed;
    else looseRefunds.push({ id: refund.id, day, label: rule.label, amount: refund.amount_inr });
  }

  const charges = rows.map(({ txn, bought, rule, day, refunded }): LimitCharge => {
    const net = (paise(txn.amount_inr) - refunded) / 100;
    const noBonus = noBonusBrands(spec, day);
    const blocked = noBonus ? bought.filter(v => noBonus.match.test(v.brand)) : [];
    const face = bought.reduce((sum, v) => sum + v.face_value, 0);
    const blockedFace = blocked.reduce((sum, v) => sum + v.face_value, 0);
    const earning = blockedFace > 0 && face > 0 ? net * (1 - blockedFace / face) : net;
    return {
      id: txn.id, day, at: txn.txn_at, kind: rule.kind, label: rule.label, detail: brandsOf(bought), times: rule.times,
      ...(rule.kind === "voucher" && {
        voucherCount: bought.length || null,
        issuedVoucherIds: bought.flatMap(v => v.id ? [v.id] : []),
      }),
      amount: txn.amount_inr, refunded: refunded / 100,
      base: steps(spec, net) * spec.base,
      bonus: steps(spec, earning) * bonusPerStep(spec, rule.times),
      note: blockedFace > 0 ? `No bonus on ${brandsOf(blocked)}` : rule.note ?? null,
    };
  });
  return { charges, looseRefunds };
}

export type Meter = { used: number; cap: number };
export type MonthUsage = {
  month: string;
  /** Only on cards that limit vouchers separately. */
  voucher: Meter | null;
  total: Meter;
  dailyCap: number | null;
  /** Bonus points already earned on each day, for the daily limit. */
  byDay: Record<string, number>;
  /** Bonus points purchases would have earned with no limit, minus what they did. */
  lost: number;
  charges: (LimitCharge & { granted: number })[];
};

/** Walk the month in order, handing out bonus points until a limit stops them. */
export function monthUsage(spec: VoucherLimitSpec, charges: LimitCharge[], month: string): MonthUsage | null {
  const period = periodFor(spec, month);
  if (!period) return null;
  const usage: MonthUsage = {
    month, voucher: period.voucherCap ? { used: 0, cap: period.voucherCap } : null,
    total: { used: 0, cap: period.totalCap }, dailyCap: period.dailyCap ?? null, byDay: {}, lost: 0, charges: [],
  };
  const inMonth = charges.filter(c => monthOf(c.day) === month).sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
  for (const charge of inMonth) {
    const granted = Math.min(charge.bonus, roomLeft(usage, charge.day, charge.kind === "voucher"));
    if (usage.voucher && charge.kind === "voucher") usage.voucher.used += granted;
    usage.total.used += granted;
    usage.byDay[charge.day] = (usage.byDay[charge.day] ?? 0) + granted;
    usage.lost += charge.bonus - granted;
    usage.charges.push({ ...charge, granted });
  }
  return usage;
}

export const PORTAL_PURCHASE_TYPES = ["voucher", "flight", "hotel"] as const;
export type PortalPurchaseType = (typeof PORTAL_PURCHASE_TYPES)[number];
export const PORTAL_PURCHASE_LABELS: Record<PortalPurchaseType, string> = {
  voucher: "Vouchers", flight: "Flights", hotel: "Hotels",
};

export function portalActivity(usage: MonthUsage) {
  return PORTAL_PURCHASE_TYPES.map(kind => {
    const charges = usage.charges.filter(charge => charge.kind === kind);
    return {
      kind, charges,
      spent: charges.reduce((sum, c) => sum + paise(c.amount) - paise(c.refunded), 0) / 100,
      bonus: charges.reduce((sum, charge) => sum + charge.granted, 0),
      ...(kind === "voucher" && {
        voucherCount: charges.reduce((sum, c) => sum + (c.voucherCount ?? 0), 0),
        unmatched: charges.filter(c => c.voucherCount == null).length,
        walletIds: [...new Set(charges.flatMap(c => c.issuedVoucherIds ?? []))],
      }),
    };
  });
}

/** Bonus points still open. Leave out `day` to ignore the one-day limit. */
function roomLeft(usage: MonthUsage, day: string | null, voucher: boolean): number {
  return Math.max(0, Math.min(
    usage.total.cap - usage.total.used,
    voucher && usage.voucher ? usage.voucher.cap - usage.voucher.used : Infinity,
    day && usage.dailyCap ? usage.dailyCap - (usage.byDay[day] ?? 0) : Infinity,
  ));
}

export type VoucherRoom = {
  /** This month: bonus points left, and the rupees of vouchers that use them. */
  points: number;
  rupees: number;
  /** Today, once a one-day limit is counted. Equal to the month without one. */
  todayRupees: number;
};

export function voucherRoom(spec: VoucherLimitSpec, usage: MonthUsage, today: string): VoucherRoom {
  return purchaseRoom(spec, usage, today, "voucher");
}

export function purchaseRate(spec: VoucherLimitSpec, kind: PortalPurchaseType): number {
  return kind === "voucher" ? spec.voucherTimes : spec.earns.find(rule => rule.kind === kind)?.times ?? 1;
}

export function purchaseRoom(spec: VoucherLimitSpec, usage: MonthUsage, today: string, kind: PortalPurchaseType): VoucherRoom {
  const perStep = bonusPerStep(spec, purchaseRate(spec, kind));
  const rupees = (points: number) => perStep > 0 ? Math.floor(points / perStep) * spec.unit : 0;
  const isVoucher = kind === "voucher";
  const points = roomLeft(usage, null, isVoucher);
  return { points, rupees: rupees(points), todayRupees: rupees(roomLeft(usage, today, isVoucher)) };
}

export type PurchaseEstimate = {
  base: number;
  bonus: number;
  total: number;
  spend: { fullRate: number; partialRate: number; baseRate: number; noPoints: number };
};

/** Points for one eligible purchase made today. */
export function estimatePurchase(
  spec: VoucherLimitSpec, usage: MonthUsage, rupees: number, today: string, kind: PortalPurchaseType = "voucher",
): PurchaseEstimate {
  const count = steps(spec, rupees);
  const base = count * spec.base;
  const perStep = bonusPerStep(spec, purchaseRate(spec, kind));
  const bonus = Math.min(count * perStep, roomLeft(usage, today, kind === "voucher"));
  const fullSteps = perStep > 0 ? Math.floor(bonus / perStep) : 0;
  const partialSteps = bonus > fullSteps * perStep ? 1 : 0;
  const amount = Number.isFinite(rupees) && rupees > 0 ? paise(rupees) : 0;
  return {
    base, bonus, total: base + bonus,
    spend: {
      fullRate: fullSteps * spec.unit,
      partialRate: partialSteps * spec.unit,
      baseRate: (count - fullSteps - partialSteps) * spec.unit,
      noPoints: (amount - count * spec.unit * 100) / 100,
    },
  };
}

/** Months to offer, newest first: this one back to the first with known rules. */
export function limitMonths(specs: VoucherLimitSpec[], today: string, max = 12): string[] {
  const first = specs.flatMap(s => s.periods.map(p => p.from)).sort()[0];
  if (!first) return [];
  const out: string[] = [];
  for (let month = monthOf(today); month >= first && out.length < max; month = addMonths(month, -1)) out.push(month);
  return out;
}
