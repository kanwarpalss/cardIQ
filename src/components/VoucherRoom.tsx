"use client";

import { useEffect, useState } from "react";
import { CARD_REGISTRY } from "@/lib/cards/registry";
import { fmtDate, fmtNum, parseRupees } from "@/lib/format";
import { istDay } from "@/lib/rewards/dates";
import { refreshVoucherLimits, useVoucherLimits } from "@/lib/voucher-limits-cache";
import {
  addMonths, daysToReset, estimatePurchase, limitMonths, monthOf, monthPace, monthUsage, voucherRoom,
  type Meter, type MonthUsage,
} from "@/lib/voucher-limits/limits";
import type { LimitCard, VoucherLimitsPayload } from "@/lib/voucher-limits/load";
import { NO_VOUCHER_BONUS, VOUCHER_LIMITS, type VoucherLimitSpec } from "@/lib/voucher-limits/rules";
import { CardFace } from "./CardVisual";

const viewKey = "cardiq:voucher-room:view";
const control = "min-h-11 rounded-lg border border-rim bg-surface px-3 py-2 text-sm text-mist";

const inr = (value: number) => "₹" + value.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const monthName = (month: string, style: "long" | "short" = "long") =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: style, ...(style === "long" ? { year: "numeric" } : {}), timeZone: "UTC" });
const nameOf = (card: { nickname: string | null; product_key: string }) =>
  card.nickname || CARD_REGISTRY[card.product_key]?.display_name || card.product_key;
const dayLabel = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const syncedAt = (at: string) =>
  new Date(at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const plural = (n: number, word: string) => `${fmtNum(n)} ${word}${n === 1 ? "" : "s"}`;

type CardMonth = { card: LimitCard; spec: VoucherLimitSpec; usage: MonthUsage };

function cardMonths(data: VoucherLimitsPayload | null, month: string): CardMonth[] {
  return (data?.cards ?? []).flatMap(card => {
    const spec = VOUCHER_LIMITS[card.product_key];
    const usage = spec && monthUsage(spec, card.charges, month);
    return usage ? [{ card, spec, usage }] : [];
  });
}

function LimitBar({ label, meter, pace, tone }: { label: string; meter: Meter; pace: number | null; tone: string }) {
  const share = Math.min(1, meter.used / meter.cap);
  const full = meter.used >= meter.cap;
  const color = full ? "#b93640" : tone;
  const left = meter.cap - meter.used;
  const hover = `${fmtNum(left)} points left${pace === null ? "" : `. Even pace for today: ${fmtNum(meter.cap * pace)}`}`;
  return <div title={hover}>
    <div className="flex items-baseline justify-between gap-3 text-sm">
      <span className="text-mist">{label}</span>
      <span className="shrink-0 tabular-nums"><strong className="font-semibold">{fmtNum(meter.used)}</strong> of {fmtNum(meter.cap)}</span>
    </div>
    <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={meter.cap} aria-valuenow={meter.used} aria-valuetext={hover}
      className="relative mt-1.5 h-3 rounded-full bg-raised">
      <div className="h-full rounded-full" style={{
        width: `${share * 100}%`, minWidth: meter.used > 0 ? 6 : 0,
        backgroundImage: `repeating-linear-gradient(-45deg, ${color} 0 5px, ${color}cc 5px 10px)`,
      }} />
      {pace !== null && <span aria-hidden="true" className="absolute -inset-y-1 w-0.5 rounded bg-mist" style={{ left: `min(calc(100% - 2px), ${pace * 100}%)` }} />}
    </div>
  </div>;
}

function Purchases({ usage }: { usage: MonthUsage }) {
  return <ul className="divide-y divide-wire border-t border-wire text-sm">
    {[...usage.charges].reverse().map(c => <li key={c.id} className="flex items-start justify-between gap-3 py-2.5">
      <span className="min-w-0">
        <span className="block break-words font-medium text-mist">{c.detail ?? c.label}</span>
        <span className="block text-xs text-mist/80">
          {dayLabel(c.day)} · {c.detail ? `${c.label} ` : ""}{c.times}X
          {c.refunded > 0 && ` · ${inr(c.refunded)} refunded`}
        </span>
        {c.note && <span className="block text-xs text-amber">{c.note}</span>}
        {c.granted < c.bonus && <span className="block text-xs text-ruby">Limit cut {fmtNum(c.bonus - c.granted)} bonus points</span>}
      </span>
      <span className="shrink-0 text-right tabular-nums">
        <span className="block font-medium">{inr(c.amount)}</span>
        <span className="block text-xs text-mist/80">+{fmtNum(c.granted)} estimated bonus</span>
      </span>
    </li>)}
  </ul>;
}

function CardRoom({ item, today, current, open, onToggle }: {
  item: CardMonth; today: string; current: boolean; open: boolean; onToggle: () => void;
}) {
  const { card, spec, usage } = item;
  const room = voucherRoom(spec, usage, today);
  const pace = current ? monthPace(today) : null;
  const count = usage.charges.length;
  const unused = Math.min(usage.voucher ? usage.voucher.cap - usage.voucher.used : Infinity, usage.total.cap - usage.total.used);
  return <article aria-label={nameOf(card)} className="min-w-0 space-y-4 rounded-2xl border border-rim bg-surface p-4 shadow-card">
    <div className="flex items-center gap-3">
      <span className="flex h-9 shrink-0 items-center"><CardFace productKey={card.product_key} /></span>
      <h3 className="min-w-0 flex-1 break-words text-sm font-semibold">{nameOf(card)} <span className="font-normal text-mist/80">••{card.last4}</span></h3>
    </div>
    {current ? <div>
      <p className="text-3xl font-semibold tracking-tight tabular-nums text-mist">{inr(room.todayRupees)}</p>
      <p className="mt-0.5 text-sm text-mist">
        at the full {spec.voucherTimes}X rate today on eligible {spec.shop}.
      </p>
      {room.rupees !== room.todayRupees && <p className="mt-1 text-sm text-mist/85">
        {inr(room.rupees)} of monthly room before the daily limit.
      </p>}
      <p className="mt-0.5 text-xs text-mist/85">No bonus on {spec.except}.</p>
    </div> : <div>
      <p className="text-3xl font-semibold tracking-tight tabular-nums text-mist">{fmtNum(usage.total.used)}</p>
      <p className="mt-0.5 text-sm text-mist">estimated bonus points. {usage.lost > 0
        ? `Limits cut ${fmtNum(usage.lost)} bonus points.` : `${fmtNum(unused)} voucher bonus points went unused.`}</p>
    </div>}
    <div className="space-y-3">
      {usage.voucher && <LimitBar label="Voucher bonus" meter={usage.voucher} pace={pace} tone="#174e4b" />}
      <LimitBar label={`All ${spec.portal} bonus`} meter={usage.total} pace={pace} tone="#665187" />
    </div>
    {count === 0 ? <p className="text-sm text-mist/80">No {spec.portal} purchases this month.</p> : <div>
      <button type="button" aria-expanded={open} onClick={onToggle}
        className="flex min-h-11 w-full items-center justify-between rounded-lg text-left text-sm font-medium text-teal hover:underline">
        {plural(count, "portal purchase")} counted <span aria-hidden="true">{open ? "▴" : "▾"}</span>
      </button>
      {open && <Purchases usage={usage} />}
    </div>}
    {card.looseRefunds.filter(r => monthOf(r.day) === usage.month).map(r => <p key={r.id} className="text-xs text-amber">
      A {r.label} refund of {inr(r.amount)} on {dayLabel(r.day)} matches no purchase, so it isn’t counted.
    </p>)}
  </article>;
}

function AmountBox({ items, today, text, onText }: { items: CardMonth[]; today: string; text: string; onText: (value: string) => void }) {
  const paise = parseRupees(text);
  const rupees = paise === null ? null : paise / 100;
  const results = rupees === null ? [] : items.map(item => ({ ...item, points: estimatePurchase(item.spec, item.usage, rupees, today) }))
    .sort((a, b) => b.points.total - a.points.total);
  const best = results.length > 1 && results[0].points.total > results[1].points.total ? results[0].card.id : null;
  return <div className="space-y-3 rounded-2xl border border-rim bg-surface p-4 shadow-card">
    <label className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm font-semibold">
      If I buy vouchers today for
      <span className="flex items-center gap-1.5">₹
        <input inputMode="decimal" autoComplete="off" value={text} onChange={e => onText(e.target.value)}
          aria-invalid={text.trim() !== "" && rupees === null} className={`${control} w-32 text-base font-semibold tabular-nums`} />
      </span>
    </label>
    {rupees === null ? <p className="text-sm text-mist/80">{text.trim() ? "Enter the amount in rupees, like 20,000." : "Enter an amount to compare your cards."}</p>
      : <ul className="grid gap-2 md:grid-cols-2">{results.map(({ card, spec, points }) =>
        <li key={card.id} className={`rounded-xl border p-3 ${best === card.id ? "border-emerald/50 bg-sage" : "border-rim bg-surface"}`}>
          <div className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate text-sm font-semibold">{nameOf(card)}{best === card.id && <span className="ml-2 text-xs font-semibold text-emerald">Most points</span>}</span>
            <span className="shrink-0 text-sm"><strong className="text-xl font-semibold tabular-nums">{fmtNum(points.total)}</strong> points</span>
          </div>
          <p className="mt-1 text-xs text-mist/85">{[
            points.spend.fullRate > 0 && `${inr(points.spend.fullRate)} at ${spec.voucherTimes}X`,
            points.spend.partialRate > 0 && `${inr(points.spend.partialRate)} with a partial bonus`,
            points.spend.baseRate > 0 && `${inr(points.spend.baseRate)} at the ordinary rate`,
            points.spend.noPoints > 0 && `${inr(points.spend.noPoints)} earns no points`,
          ].filter(Boolean).join(" · ") || `Points are earned in steps of ${inr(spec.unit)}.`}</p>
        </li>)}</ul>}
  </div>;
}

function Rules({ items, others }: { items: CardMonth[]; others: VoucherLimitsPayload["others"] }) {
  const reasons = new Map<string, string[]>();
  for (const card of others) {
    const why = NO_VOUCHER_BONUS[card.product_key] ?? "not checked for voucher bonuses yet";
    reasons.set(why, [...reasons.get(why) ?? [], nameOf(card)]);
  }
  return <details className="disclosure-panel">
    <summary className="min-h-11">The rules behind this <span aria-hidden="true">▾</span></summary>
    <div className="space-y-4 text-sm text-mist">
      {items.map(({ card, spec }) => <div key={card.id} className="space-y-1.5">
        <h3 className="font-semibold">{nameOf(card)}</h3>
        <ul className="list-disc space-y-1 pl-5">{spec.rules.map(rule => <li key={rule}>{rule}</li>)}</ul>
        <p className="text-xs text-mist/80">Checked {fmtDate(spec.checked_on)}: {spec.sources.map((s, i) => <span key={s.url}>
          {i > 0 && ", "}<a className="text-teal underline" href={s.url} target="_blank" rel="noreferrer">{s.label}</a>
        </span>)}</p>
      </div>)}
      {reasons.size > 0 && <div className="space-y-1.5">
        <h3 className="font-semibold">Your other cards</h3>
        <ul className="list-disc space-y-1 pl-5">{[...reasons].map(([why, names]) => <li key={why}>{names.join(", ")}: {why}.</li>)}</ul>
      </div>}
      <p>A refund frees up room only in the month of the purchase it reverses.</p>
    </div>
  </details>;
}

export default function VoucherRoom({ openCurrent = false }: { openCurrent?: boolean }) {
  const { data, loading, error: fetchError } = useVoucherLimits();
  const today = istDay(new Date());
  const thisMonth = monthOf(today);
  const [month, setMonth] = useState<string | null>(null);
  const [amount, setAmount] = useState("10,000");
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    try {
      const saved: unknown = JSON.parse(sessionStorage.getItem(viewKey) ?? "null");
      if (!saved || typeof saved !== "object") return;
      const { month: m, amount: a, open: o } = saved as Record<string, unknown>;
      if (openCurrent) {
        setMonth(null);
        sessionStorage.setItem(viewKey, JSON.stringify({ month: null, amount: a, open: o }));
      } else if (typeof m === "string" && /^\d{4}-\d{2}$/.test(m)) setMonth(m);
      if (typeof a === "string") setAmount(a);
      if (typeof o === "string") setOpen(o);
    } catch (e) { console.warn("Couldn’t restore the voucher limits view.", e); }
  }, [openCurrent]);
  function change(update: Partial<{ month: string | null; amount: string; open: string | null }>) {
    if (update.month !== undefined) setMonth(update.month);
    if (update.amount !== undefined) setAmount(update.amount);
    if (update.open !== undefined) setOpen(update.open);
    try { sessionStorage.setItem(viewKey, JSON.stringify({ month, amount, open, ...update })); }
    catch (e) { console.warn("Couldn’t remember the voucher limits view.", e); }
  }

  const error = data?.error ?? fetchError;
  const months = limitMonths((data?.cards ?? []).flatMap(c => VOUCHER_LIMITS[c.product_key] ?? []), today);
  const shown = month && months.includes(month) ? month : thisMonth;
  const items = cardMonths(data, shown);
  const current = shown === thisMonth;
  const reset = daysToReset(today);
  const stale = current && !!data?.last_sync && istDay(new Date(data.last_sync)) < today;

  return <section aria-labelledby="voucher-room-heading" className="space-y-3">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h2 id="voucher-room-heading" className="font-serif text-xl font-semibold">Can I buy more?</h2>
        {items.length > 0 && <div className="mt-0.5 text-sm text-mist/85">
          <p>Estimates use calendar months in India.{current && ` Monthly reset on 1 ${monthName(addMonths(thisMonth, 1), "short")}, ${reset === 1 ? "tomorrow" : `in ${reset} days`}.`}</p>
          <p className={stale ? "font-medium text-amber" : ""}>{data?.last_sync
            ? `Last card alert sync ${syncedAt(data.last_sync)} IST.` : "Card alert sync time unavailable."}</p>
        </div>}
      </div>
      {months.length > 0 && <span className="relative block">
        <select aria-label="Limit month" value={shown} onChange={e => change({ month: e.target.value === thisMonth ? null : e.target.value })} className={`${control} appearance-none pr-9`}>
          {months.map(m => <option key={m} value={m}>{monthName(m)}</option>)}
        </select>
        <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-3 flex items-center">⌄</span>
      </span>}
    </div>
    {error ? <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ruby/30 bg-surface p-3 text-sm">
      {error}
      <button type="button" className="min-h-11 rounded-lg border border-rim px-3 py-2 text-sm font-medium text-teal hover:bg-raised" onClick={() => void refreshVoucherLimits()}>Retry</button>
    </div> : loading && !data ? <p role="status" className="text-sm">Working out your limits…</p> : data?.cards.length === 0 ? <>
      <p className="rounded-xl border border-rim bg-surface p-4 text-sm">There are no voucher bonus limits to show for your current cards.</p>
      <Rules items={[]} others={data.others} />
    </> : <>
      <div className="grid items-start gap-3 md:grid-cols-2">
        {items.map(item => <CardRoom key={item.card.id} item={item} today={today} current={current}
          open={open === item.card.id} onToggle={() => change({ open: open === item.card.id ? null : item.card.id })} />)}
      </div>
      {current && <p className="flex items-center gap-2 text-xs text-mist/85">
        <span aria-hidden="true" className="inline-block h-4 w-0.5 rounded bg-mist" /> Even pace: where a bar would be if you spread the limit over the month.
      </p>}
      {current && <AmountBox items={items} today={today} text={amount} onText={value => change({ amount: value })} />}
      <Rules items={items} others={data?.others ?? []} />
    </>}
  </section>;
}

/** The same answer in one line, for Home. Says nothing until it has an answer. */
export function VoucherRoomLine({ onOpen }: { onOpen: () => void }) {
  const { data } = useVoucherLimits();
  const today = istDay(new Date());
  const items = data?.error ? [] : cardMonths(data, monthOf(today));
  if (items.length === 0) return null;
  return <button type="button" onClick={onOpen}
    className="flex min-h-11 w-full flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-2xl border border-rim bg-sage px-4 py-3 text-left text-sm text-mist shadow-card hover:border-teal/40">
    <span className="font-medium">Estimated voucher spend at full bonus today</span>
    <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {items.map(({ card, spec, usage }) => <span key={card.id}>{nameOf(card)} <strong className="font-semibold tabular-nums">{inr(voucherRoom(spec, usage, today).todayRupees)}</strong></span>)}
      <span aria-hidden="true" className="text-teal">→</span>
    </span>
  </button>;
}

export function MonthlyVoucherRoom({ onOpen }: { onOpen: () => void }) {
  const { data, loading, error } = useVoucherLimits();
  const today = istDay(new Date());
  const month = monthOf(today);
  const items = cardMonths(data, month);
  const issue = data?.error ?? error;
  return <section aria-label="Monthly voucher bonus room" className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-2xl border border-rim bg-sage px-4 py-3">
    <div className="min-w-0 flex-1 basis-60">
      <h2 className="font-semibold text-mist">{monthName(month, "short")} voucher bonus room</h2>
      {issue ? <p role="alert" className="text-sm text-ruby">Couldn’t load monthly bonus room.</p>
        : loading && !data ? <p role="status" className="text-sm">Working out the monthly limits…</p>
          : !items.length ? <p className="text-sm">No tracked voucher bonus limits.</p>
            : <>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                {items.map(({ card, spec, usage }) => <span key={card.id}>{nameOf(card)} <strong className="tabular-nums">{inr(voucherRoom(spec, usage, today).rupees)}</strong></span>)}
              </div>
              <p className="mt-1 text-sm text-mist/85">Estimated full-rate spend this month, before any daily limit.</p>
            </>}
    </div>
    <button type="button" onClick={issue ? () => void refreshVoucherLimits() : onOpen}
      className="min-h-11 rounded-lg border border-rim bg-surface px-3 text-sm font-semibold text-teal hover:bg-raised">
      {issue ? "Retry monthly limits" : "Can I buy more? →"}
    </button>
  </section>;
}
