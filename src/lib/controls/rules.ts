// The daily money checks. Each rule is a plain function from facts to findings, so
// it can be tested with made-up facts. Tuned on the real ledger of Nov to Dec 2026:
// a rule that cries wolf gets the whole list ignored, so each one says why it stays
// quiet as carefully as why it speaks.

import { createHash } from "crypto";
import type { Bill, Conversion, Payment, Redemption } from "./mail";

export type ControlTxn = {
  id: string;
  /** Account, after replaced card numbers are folded together. */
  card: string;
  at: string;
  day: string;
  type: "debit" | "credit";
  /** What KP pays: billed where a statement has shown it. */
  amount: number;
  alertAmount: number;
  billed: boolean;
  currency: string;
  originalAmount: number;
  merchant: string;
  /** Confirmed order receipts behind this charge. */
  orders: number;
};
export type ControlRefund = { id: string; merchant: string; amount: number; on: string; /** The ledger credit already matched to it. */ creditId: string | null; /** Account it was promised to, when the shop said. */ card: string | null };
/** In the order they were saved, so the last one for a day is that day's final balance. */
export type PointsReading = { card: string; bank: string | null; balance: number; on: string };
export type Finding = { key: string; rule: string; /** 1 needs action now, 2 worth asking about, 3 good to know. */ rank: 1 | 2 | 3; amount: number; text: string; /** A few words, for when it shares a line. */ short?: string };

/** AI HQ's list cuts a line here, without a word. Nothing below may write a longer one. */
export const LINE = 300;

const DAY = 86400000;
export const inr = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
export const num = (n: number) => n.toLocaleString("en-IN");
export const shortDay = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const gap = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);
const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const sum = (ns: number[]) => Math.round(ns.reduce((a, b) => a + b, 0) * 100) / 100;
type Name = (card: string) => string;
/** As many parts as fit on one line, then how many didn't. */
function listed(before: string, parts: string[], between: string, after: string): string {
  for (let n = parts.length; n > 0; n--) {
    const line = `${before}${parts.slice(0, n).join(between)}${n < parts.length ? `${between}and ${parts.length - n} more` : ""}${after}`;
    if (line.length <= LINE) return line;
  }
  return `${before}${parts.length} in all${after}`;
}

/** "Book Shop" and "THE BOOK SHOP PVT LTD" are one shop: banks spell a refund's shop their own way. */
function sameShop(a: string, b: string): boolean {
  const [x, y] = [a, b].map((s) => words(s).replace(/^(?:the|www) /, ""));
  return Boolean(x && y) && (x.includes(y) || y.includes(x) || x.split(" ")[0] === y.split(" ")[0]);
}

/** A credit that undoes a debit: same account, same rupees or same foreign amount, no more than a day earlier.
 *  One from another shop counts only if that shop had no such charge itself. */
function refunder(txns: ControlTxn[]) {
  const credits = txns.filter((t) => t.type === "credit");
  const debits = txns.filter((t) => t.type === "debit");
  const used = new Set<string>();
  const undoes = (c: ControlTxn, t: ControlTxn) => c.card === t.card && Date.parse(c.at) >= Date.parse(t.at) - DAY &&
    (Math.abs(c.amount - t.amount) < 0.01 || (t.currency !== "INR" && c.currency === t.currency && Math.abs(c.originalAmount - t.originalAmount) < 0.005));
  return (t: ControlTxn): boolean => {
    const free = credits.filter((c) => !used.has(c.id) && undoes(c, t));
    const hit = free.find((c) => sameShop(c.merchant, t.merchant)) ??
      free.find((c) => !debits.some((d) => !sameShop(d.merchant, t.merchant) && sameShop(d.merchant, c.merchant) && undoes(c, d)));
    if (hit) used.add(hit.id);
    return Boolean(hit);
  };
}

/** Statement rows carry a day, not a time, and are saved at noon Indian time. */
const noTime = (at: string) => new Date(at).toISOString().slice(11, 19) === "06:30:00";

/** Same card, shop and amount twice within ten minutes, with no refund and no second receipt. */
export function doubleCharges(txns: ControlTxn[], name: Name): Finding[] {
  const refunded = refunder(txns);
  const debits = txns.filter((t) => t.type === "debit" && t.amount >= 200).sort((a, b) => a.at.localeCompare(b.at));
  const out: Finding[] = [];
  const last = new Map<string, ControlTxn>();
  for (const t of debits) {
    const key = `${t.card}|${words(t.merchant)}|${t.currency}|${t.originalAmount}`;
    const before = last.get(key);
    last.set(key, t);
    if (!before || (noTime(before.at) && noTime(t.at)) || Date.parse(t.at) - Date.parse(before.at) > 10 * 60000) continue;
    if ((before.orders > 0 && t.orders > 0) || refunded(t)) continue;
    out.push({ short: `${t.merchant} ${inr(t.amount)} twice on ${shortDay(t.day)}`, key: `double:${t.id}`, rule: "double_charge", rank: t.amount >= 1000 ? 1 : 3, amount: t.amount,
      text: `${t.merchant} charged ${name(t.card)} ${inr(t.amount)} twice within ten minutes on ${shortDay(t.day)}, and neither has been refunded. Did you buy two?` });
  }
  return out;
}

/** Repeated tiny foreign charges from one shop: how stolen card numbers are tested, or a trial that keeps billing. */
export function tinyRepeats(txns: ControlTxn[], name: Name): Finding[] {
  const refunded = refunder(txns);
  const groups = new Map<string, ControlTxn[]>();
  for (const t of txns) {
    if (t.type !== "debit" || t.currency === "INR" || t.amount <= 0 || t.amount > 200 || refunded(t)) continue;
    const key = `${t.card}|${words(t.merchant)}`;
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  return [...groups.values()].filter((g) => g.length >= 3).map((g) => {
    const days = g.map((t) => t.day).sort();
    const same = g.every((t) => t.originalAmount === g[0].originalAmount);
    return { key: `tiny:${g[0].card}:${words(g[0].merchant).replace(/ /g, "-")}:${days[0].slice(0, 7)}`, rule: "tiny_repeats", rank: 1 as const, amount: sum(g.map((t) => t.amount)),
      text: `${g[0].merchant} took ${g.length} tiny charges${same ? ` of ${g[0].currency} ${g[0].originalAmount}` : ""} from ${name(g[0].card)} between ${shortDay(days[0])} and ${shortDay(days.at(-1)!)}, none refunded. Thieves test stolen cards this way. If this isn't your own ${g[0].merchant} account, block the card.` };
  });
}

/** A shop said the refund is on its way, and ten days later the card doesn't show it. */
export function missingRefunds(refunds: ControlRefund[], txns: ControlTxn[], today: string, name: Name): Finding[] {
  const credits = txns.filter((t) => t.type === "credit");
  // One credit is one refund. Those that named their card choose first, then the oldest.
  const used = new Set(refunds.map((r) => r.creditId));
  const waiting = refunds.filter((r) => !r.creditId).sort((a, b) => Number(!a.card) - Number(!b.card) || a.on.localeCompare(b.on));
  return waiting.flatMap((r) => {
    const arrived = credits.find((c) => !used.has(c.id) && (!r.card || c.card === r.card) && Math.abs(c.amount - r.amount) < 0.01 && gap(r.on, c.day) >= -3);
    if (arrived) used.add(arrived.id);
    const age = gap(r.on, today);
    if (arrived || r.amount < 50 || age < 10 || age > 75) return [];
    return [{ short: `${r.merchant} refund of ${inr(r.amount)}, promised ${shortDay(r.on)}, not seen`, key: `refund:${r.id}`, rule: "refund_missing", rank: r.amount >= 500 ? 2 as const : 3 as const, amount: r.amount,
      text: `${r.merchant} said on ${shortDay(r.on)} that ${inr(r.amount)} was being refunded${r.card ? ` to ${name(r.card)}` : ""}. ${age} days on, ${r.card ? "it isn't there" : "no card shows it"}.` }];
  });
}

/** The statement billed clearly more than the alert said. Tips and currency rates move a little; this is more. */
export function billedHigher(txns: ControlTxn[], name: Name): Finding[] {
  return txns.flatMap((t) => {
    const extra = Math.round((t.amount - t.alertAmount) * 100) / 100;
    if (!t.billed || t.type !== "debit" || t.alertAmount <= 0 || extra < 200 || extra / t.alertAmount < 0.05) return [];
    return [{ short: `${t.merchant} on ${shortDay(t.day)} billed ${inr(extra)} above its alert`, key: `billed:${t.id}`, rule: "billed_higher", rank: 3 as const, amount: extra,
      text: `${t.merchant} billed ${name(t.card)} ${inr(t.amount)} for ${shortDay(t.day)}, ${inr(extra)} more than the alert said. Usually a tip or a changed fare.` }];
  });
}

/** Bills still owed near their date, missed, or finished late. `payments` must already be merged. */
export function billFindings(bills: Bill[], payments: Payment[], today: string, accountOf: (last4: string) => string, name: Name): Finding[] {
  const latest = new Map<string, Bill>();
  for (const b of bills) {
    const key = `${accountOf(b.last4)}|${b.dueOn}`;
    const held = latest.get(key);
    // CRED and the bank can both announce one bill, and a bill can be revised. Keep the newest that
    // says when it was made, then the larger: asking about too much beats missing some.
    const newer = (b.billedOn ?? "").localeCompare(held?.billedOn ?? "") || b.total - (held?.total ?? 0);
    latest.set(key, !held || newer > 0 ? b : held);
  }
  const byAccount = new Map<string, Bill[]>();
  for (const b of [...latest.values()].sort((x, y) => x.dueOn.localeCompare(y.dueOn))) byAccount.set(accountOf(b.last4), [...(byAccount.get(accountOf(b.last4)) ?? []), b]);
  // HSBC's own reminder doesn't print the day, but its bills are due 19 days after they're made.
  const madeOn = (b: Bill) => b.billedOn ?? new Date(Date.parse(b.dueOn) - 19 * DAY).toISOString().slice(0, 10);
  // Each payment belongs to one bill: the newest one made before it. On a bill's own day it may already
  // be counted inside that bill, so it only counts when it is exactly the bill.
  const billOf = (p: Payment) => byAccount.get(accountOf(p.last4))?.findLast((b) => p.on > madeOn(b) || (p.on === madeOn(b) && Math.abs(p.amount - b.total) <= 1));
  const late: { bill: Bill; account: string; clearedOn: string }[] = [];
  const open = [...latest.values()].flatMap((b): Finding[] => {
    const account = accountOf(b.last4);
    const mine = payments.filter((p) => billOf(p) === b).sort((a, b2) => a.on.localeCompare(b2.on));
    const left = gap(today, b.dueOn);
    if (b.total < 1 || left > 7 || left < -45) return [];
    let run = 0;
    // CRED drops paise from some totals, so a rupee short is paid.
    const clearedOn = mine.find((p) => (run = sum([run, p.amount])) >= b.total - 1)?.on ?? null;
    const label = name(account), key = `bill:${account}:${b.dueOn}`;
    if (clearedOn && clearedOn <= b.dueOn) return [];
    if (clearedOn) {
      late.push({ bill: b, account, clearedOn });
      return [];
    }
    const paid = sum(mine.map((p) => p.amount));
    const owed = sum([b.total, -paid]);
    // Anything unpaid is carried into the next bill. One smaller than that proves this was paid some other way.
    const all = byAccount.get(account)!, next = all[all.indexOf(b) + 1];
    if (next && next.total < owed - 1) return [];
    const sofar = paid > 0 ? `emails show ${inr(paid)} of its ${inr(b.total)} paid, so ${inr(owed)} is left` : `no payment email has arrived for its ${inr(b.total)}`;
    return left >= 0
      ? [{ key, rule: "bill_due", rank: 1, amount: owed, text: `${label} is due ${left === 0 ? "today" : left === 1 ? "tomorrow" : `on ${shortDay(b.dueOn)}`}: ${sofar}.` }]
      : [{ key: `${key}:missed`, rule: "bill_missed", rank: 1, amount: owed, text: `${label} was due ${shortDay(b.dueOn)}: ${paid > 0 ? sofar : `no payment email ever arrived for its ${inr(b.total)}`}.${next ? ` Its next bill, ${inr(next.total)}, may include it.` : ""} If you paid another way, ignore this; if not, pay today.` }];
  });
  if (!late.length) return open;
  late.sort((a, b) => a.bill.dueOn.localeCompare(b.bill.dueOn));
  const newest = late.at(-1)!;
  const list = late.map((l) => { const d = gap(l.bill.dueOn, l.clearedOn); return `${name(l.account)} ${inr(l.bill.total)} on ${shortDay(l.clearedOn)}, ${d} day${d === 1 ? "" : "s"} late`; });
  return [...open, { key: `late:${newest.account}:${newest.bill.dueOn}`, rule: "bill_late", rank: 2, amount: sum(late.map((l) => l.bill.total)),
    text: listed(`${late.length === 1 ? "A bill was" : `${late.length} bills were`} finished late: `, list, "; ", ". Banks can charge interest for this. Automatic full payment would stop it.") }];
}

/** Bills for a card cardIQ has no charges for. */
export function untrackedCards(bills: Bill[], known: (last4: string) => boolean): Finding[] {
  const newest = new Map<string, Bill>();
  for (const b of bills) if (!known(b.last4) && b.dueOn > (newest.get(b.last4)?.dueOn ?? "")) newest.set(b.last4, b);
  return [...newest.values()].map((b) => ({ key: `untracked:${b.last4}`, rule: "untracked_card", rank: 2 as const, amount: b.total,
    text: `${b.bank} card ••${b.last4} gets bills (latest ${inr(b.total)}, due ${shortDay(b.dueOn)}), but cardIQ has none of its charges, so nothing on it is being checked. Should cardIQ track it?` }));
}

/** Points that left without a reason: redeemed but never converted, converted but never confirmed, or just gone. */
export function pointsFindings(redemptions: Redemption[], conversions: Conversion[], readings: PointsReading[], now: Date, name: Name): Finding[] {
  const out: Finding[] = [];
  const old = (at: string, days: number) => now.getTime() - Date.parse(at) >= days * DAY;
  const istDay = (at: string) => new Date(Date.parse(at) + 330 * 60000).toISOString().slice(0, 10);
  // "TECP" references are transfers to a partner, and Axis emails each one's progress.
  // Other references are bookings; the few hundred points on those aren't worth a question.
  const quiet = redemptions.filter((r) => old(r.at, 1) && !conversions.some((c) => c.ref === r.ref) && (/^TECP/.test(r.ref) || r.points >= 1000))
    .sort((a, b) => a.at.localeCompare(b.at));
  if (quiet.length) {
    const list = quiet.map((r) => `${num(r.points)} on ${shortDay(istDay(r.at))}`);
    const total = sum(quiet.map((r) => r.points));
    out.push({ key: `redeemed:${quiet.at(-1)!.ref}`, rule: "points_unexplained", rank: 1, amount: total,
      text: quiet.length === 1
        ? `${num(total)} Axis points were spent on Travel EDGE on ${shortDay(istDay(quiet[0].at))} (reference ${quiet[0].ref}), and no transfer email followed. Did you do it, and where did they go? If you didn't, call Axis.`
        : listed(`${quiet.length} times, Axis points left Travel EDGE with no transfer email: `, list, ", ", `. That's ${num(total)} in all. Did you do all of them? If you didn't, call Axis.`) });
  }
  for (const ref of new Set(conversions.map((c) => c.ref))) {
    const steps = conversions.filter((c) => c.ref === ref);
    const failed = steps.find((c) => c.status === "failed"), c = failed ?? steps[0];
    if (steps.some((d) => d.status === "done") || (!failed && !old(c.at, 5))) continue;
    const points = redemptions.find((r) => r.ref === ref)?.points ?? 0;
    const transfer = `The transfer of ${points ? `${num(points)} Axis points` : "Axis points"} to ${c.program}`, on = shortDay(istDay(c.at));
    out.push({ key: `conversion:${ref}${failed ? ":failed" : ""}`, rule: "points_stuck", rank: 1, amount: points, text: failed
      ? `${transfer} failed on ${on} (reference ${ref}). Check that Axis gave the points back.`
      : `${transfer} started on ${on} and still hasn't been confirmed (reference ${ref}). Axis usually confirms within two days.` });
  }
  // Each redemption email states the balance left. The next one must start from at least that.
  const byAccount = new Map<string, Redemption[]>();
  for (const r of redemptions) byAccount.set(r.account, [...(byAccount.get(r.account) ?? []), r]);
  for (const list of byAccount.values()) {
    const sorted = [...list].sort((a, b) => a.at.localeCompare(b.at));
    for (let i = 1; i < sorted.length; i++) {
      const gone = sorted[i - 1].left - (sorted[i].left + sorted[i].points);
      if (gone >= 500) out.push({ key: `points-gap:${sorted[i].ref}`, rule: "points_vanished", rank: 1, amount: gone,
        text: `${num(gone)} Axis points disappeared between ${shortDay(istDay(sorted[i - 1].at))} and ${shortDay(istDay(sorted[i].at))} with no redemption email. Refunds take some back; anything more needs an answer from Axis.` });
    }
  }
  // Saved balances: a fall bigger than the redemptions in between.
  const byCard = new Map<string, PointsReading[]>();
  // The last one saved for a day replaces the earlier ones.
  for (const r of readings) byCard.set(r.card, [...(byCard.get(r.card) ?? []).filter((x) => x.on !== r.on), r]);
  const steps = [...byCard].flatMap(([card, list]) => {
    const sorted = [...list].sort((a, b) => a.on.localeCompare(b.on));
    return sorted.slice(1).map((after, i) => ({ card, before: sorted[i], after }));
  }).sort((a, b) => a.after.on.localeCompare(b.after.on));
  // Redemption emails are all Axis, and each can explain one fall only.
  const unused = [...redemptions].sort((a, b) => a.at.localeCompare(b.at));
  for (const { card, before, after } of steps) {
    let gone = before.balance - after.balance, spent = 0;
    for (const r of after.bank === "axis" ? [...unused] : []) {
      if (gone < 500) break;
      if (istDay(r.at) < before.on || istDay(r.at) > after.on) continue;
      unused.splice(unused.indexOf(r), 1);
      gone -= r.points;
      spent += r.points;
    }
    if (gone >= 500 && gap(after.on, istDay(now.toISOString())) <= 45) out.push({ key: `points-drop:${card}:${after.on}`, rule: "points_vanished", rank: 2, amount: gone,
      text: `${name(card)} had ${num(before.balance)} points on ${shortDay(before.on)} and ${num(after.balance)} on ${shortDay(after.on)}. ${spent ? `Redemptions explain ${num(spent)}; ${num(gone)} are` : `That's ${num(gone)}`} unexplained. Did you redeem them?` });
  }
  return out;
}

/** Most urgent first, biggest first. Small things to know share one line, because KP's list must stay
 *  short. Past the limit, one line says how many more there are: never drop any silently. */
export function shortlist(findings: Finding[], limit = 12): { key: string; text: string }[] {
  const seen = new Set<string>();
  const sorted = findings.filter((f) => !seen.has(f.key) && seen.add(f.key)).sort((a, b) => a.rank - b.rank || b.amount - a.amount);
  const keyFor = (prefix: string, group: Finding[]) => `${prefix}:${createHash("sha256").update(group.map((f) => f.key).sort().join("|")).digest("hex").slice(0, 10)}`;
  const main = sorted.filter((f) => f.rank < 3), small = sorted.filter((f) => f.rank === 3);
  const cutMark = "… (ask Claude for the rest)";
  const whole = (text: string) => (text.length <= LINE ? text : `${text.slice(0, LINE - cutMark.length)}${cutMark}`);
  const items = main.slice(0, limit).map(({ key, text }) => ({ key, text: whole(text) }));
  if (small.length === 1) items.push({ key: small[0].key, text: whole(small[0].text) });
  else if (small.length) items.push({ key: keyFor("small", small), text: listed(`${small.length} small things, fine unless one looks wrong to you: `, small.map((f) => f.short ?? f.text), "; ", ".") });
  const rest = main.slice(limit);
  if (rest.length) items.push({ key: keyFor("more", rest), text: `${rest.length} more ${rest.length === 1 ? "item" : "items"} after these. Ask Claude for “the full controls list”.` });
  return items;
}
