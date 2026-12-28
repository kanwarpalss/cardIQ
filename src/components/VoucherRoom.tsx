"use client";

import { useEffect, useState } from "react";
import { CARD_REGISTRY } from "@/lib/cards/registry";
import { fmtDate, fmtNum } from "@/lib/format";
import { istDay } from "@/lib/rewards/dates";
import { refreshVoucherLimits, useVoucherLimits } from "@/lib/voucher-limits-cache";
import { addMonths, limitMonths, monthOf, monthUsage, voucherRoom } from "@/lib/voucher-limits/limits";
import type { VoucherLimitsPayload } from "@/lib/voucher-limits/load";
import { NO_VOUCHER_BONUS, VOUCHER_LIMITS } from "@/lib/voucher-limits/rules";
import { bonusRupees, PortalActivity, PortalRoomLeft, PortalSelect, type BonusPanel, type CardMonth } from "./PortalBonusPanels";

const viewKey = "cardiq:voucher-room:view";

const monthName = (month: string, style: "long" | "short" = "long") =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: style, ...(style === "long" ? { year: "numeric" } : {}), timeZone: "UTC" });
const nameOf = (card: { nickname: string | null; product_key: string }) =>
  card.nickname || CARD_REGISTRY[card.product_key]?.display_name || card.product_key;
const syncedAt = (at: string) =>
  new Date(at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

function cardMonths(data: VoucherLimitsPayload | null, month: string): CardMonth[] {
  return (data?.cards ?? []).flatMap(card => {
    const spec = VOUCHER_LIMITS[card.product_key];
    const usage = spec && monthUsage(spec, card.charges, month);
    return usage ? [{ card, spec, usage }] : [];
  });
}

function Rules({ items, others, lastSync }: {
  items: CardMonth[]; others: VoucherLimitsPayload["others"]; lastSync?: string | null;
}) {
  const reasons = new Map<string, string[]>();
  for (const card of others) {
    const why = NO_VOUCHER_BONUS[card.product_key] ?? "not checked for voucher bonuses yet";
    reasons.set(why, [...reasons.get(why) ?? [], nameOf(card)]);
  }
  return <details className="disclosure-panel">
    <summary className="min-h-11">How limits work <span aria-hidden="true">▾</span></summary>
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
      {lastSync && <p>Last card alert sync {syncedAt(lastSync)} IST.</p>}
    </div>
  </details>;
}

export default function VoucherRoom({ openCurrent = false, onOpenWallet }: {
  openCurrent?: boolean; onOpenWallet?: () => void;
}) {
  const { data, loading, error: fetchError } = useVoucherLimits();
  const today = istDay(new Date());
  const thisMonth = monthOf(today);
  const [month, setMonth] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [cardId, setCardId] = useState<string | null>(null);
  const [panel, setPanel] = useState<BonusPanel>("month");

  useEffect(() => {
    const restorePanel = () => setPanel(new URLSearchParams(window.location.search).get("bonus") === "room" ? "room" : "month");
    restorePanel();
    window.addEventListener("popstate", restorePanel);
    return () => window.removeEventListener("popstate", restorePanel);
  }, []);
  useEffect(() => {
    if (openCurrent) setMonth(null);
    try {
      const saved: unknown = JSON.parse(sessionStorage.getItem(viewKey) ?? "null");
      if (!saved || typeof saved !== "object") return;
      const { month: m, amount: a, cardId: c } = saved as Record<string, unknown>;
      if (openCurrent) {
        sessionStorage.setItem(viewKey, JSON.stringify({ month: null, amount: a, cardId: c }));
      } else if (typeof m === "string" && /^\d{4}-\d{2}$/.test(m)) setMonth(m);
      if (typeof a === "string") setAmount(a);
      if (typeof c === "string") setCardId(c);
    } catch (e) { console.warn("Couldn’t restore the portal bonus view.", e); }
  }, [openCurrent]);
  function change(update: Partial<{ month: string | null; amount: string; cardId: string | null }>) {
    if (update.month !== undefined) setMonth(update.month);
    if (update.amount !== undefined) setAmount(update.amount);
    if (update.cardId !== undefined) setCardId(update.cardId);
    try { sessionStorage.setItem(viewKey, JSON.stringify({ month, amount, cardId, ...update })); }
    catch (e) { console.warn("Couldn’t remember the portal bonus view.", e); }
  }
  function showPanel(next: BonusPanel) {
    if (panel === next) return;
    setPanel(next);
    const url = new URL(window.location.href);
    if (next === "room") url.searchParams.set("bonus", "room");
    else url.searchParams.delete("bonus");
    window.history.pushState(null, "", url);
  }

  const error = data?.error ?? fetchError;
  const months = limitMonths((data?.cards ?? []).flatMap(c => VOUCHER_LIMITS[c.product_key] ?? []), today);
  const shown = month && months.includes(month) ? month : thisMonth;
  const items = cardMonths(data, shown);
  const item = items.find(option => option.card.id === cardId) ?? items[0];
  const current = shown === thisMonth;
  const stale = current && !!data?.last_sync && istDay(new Date(data.last_sync)) < today;

  return <section aria-label="Portal bonuses" className="space-y-3">
    {error ? <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ruby/30 bg-surface p-3 text-sm">
      {error}
      <button type="button" className="min-h-11 rounded-lg border border-rim px-3 py-2 text-sm font-medium text-teal hover:bg-raised" onClick={() => void refreshVoucherLimits()}>Retry</button>
    </div> : loading && !data ? <p role="status" className="text-sm">Loading portal bonuses…</p> : !item ? <>
      <p className="rounded-xl border border-rim bg-surface p-4 text-sm">No tracked portal bonuses for your current cards.</p>
      <Rules items={[]} others={data?.others ?? []} />
    </> : <>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 sm:flex sm:flex-wrap">
        <PortalSelect aria-label="Portal card" value={item.card.id}
          onChange={e => change({ cardId: e.target.value })}>
          {items.map(({ card, spec }) => <option key={card.id} value={card.id}>
            {card.nickname || (spec.portal === "SmartBuy" ? "Infinia" : "Emeralde")} · {spec.portal}
            {items.some(option => option.card.id !== card.id && option.card.product_key === card.product_key) && ` · ••${card.last4}`}
          </option>)}
        </PortalSelect>
        <PortalSelect aria-label="Bonus month" value={shown}
          onChange={e => change({ month: e.target.value === thisMonth ? null : e.target.value })}>
          {months.map(m => <option key={m} value={m}>{monthName(m, "short")} {m.slice(0, 4)}</option>)}
        </PortalSelect>
      </div>
      <div role="group" aria-label="Portal bonus view" className="view-switch">
        <button type="button" aria-pressed={panel === "month"} onClick={() => showPanel("month")}>{current ? "This month" : "Activity"}</button>
        <button type="button" aria-pressed={panel === "room"} onClick={() => showPanel("room")}>{current ? "Room left" : "Unused room"}</button>
      </div>
      {panel === "month" ? <PortalActivity key={`${item.card.id}:${shown}`} item={item} today={today} onOpenWallet={onOpenWallet} /> : <>
        <PortalRoomLeft item={item} today={today} current={current} amount={amount} onAmount={value => change({ amount: value })} />
        <Rules items={[item]} others={data?.others ?? []} lastSync={data?.last_sync} />
      </>}
      {stale && data?.last_sync && <p className="text-sm text-amber">Last card alert sync {syncedAt(data.last_sync)} IST.</p>}
      {panel === "room" && current && <p className="text-sm text-mist/85">Monthly limits reset 1 {monthName(addMonths(thisMonth, 1), "short")} (India time).</p>}
    </>}
  </section>;
}

/** Monthly points used from the same calculation as the detailed view. */
export function VoucherRoomLine({ onOpen }: { onOpen: () => void }) {
  const { data } = useVoucherLimits();
  const today = istDay(new Date());
  const items = data?.error ? [] : cardMonths(data, monthOf(today));
  if (items.length === 0) return null;
  return <button type="button" onClick={onOpen}
    className="flex min-h-11 w-full flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-2xl border border-rim bg-sage px-4 py-3 text-left text-sm text-mist shadow-card hover:border-teal/40">
    <span className="font-semibold">Portal bonuses this month</span>
    <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {items.map(({ card, usage }) => <span key={card.id}>{nameOf(card)} <strong className="font-semibold tabular-nums">{fmtNum(usage.total.used)} / {fmtNum(usage.total.cap)} pts used</strong></span>)}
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
      <h2 className="font-semibold text-mist">Voucher spend left at full bonus · {monthName(month, "short")}</h2>
      {issue ? <p role="alert" className="text-sm text-ruby">Couldn’t load monthly bonus room.</p>
        : loading && !data ? <p role="status" className="text-sm">Working out the monthly limits…</p>
          : !items.length ? <p className="text-sm">No tracked voucher bonus limits.</p>
            : <>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                {items.map(({ card, spec, usage }) => <span key={card.id}>{nameOf(card)} <strong className="tabular-nums">{bonusRupees(voucherRoom(spec, usage, today).rupees)}</strong></span>)}
              </div>
            </>}
    </div>
    <button type="button" onClick={issue ? () => void refreshVoucherLimits() : onOpen}
      className="min-h-11 rounded-lg border border-rim bg-surface px-3 text-sm font-semibold text-teal hover:bg-raised">
      {issue ? "Retry monthly limits" : "Portal bonuses →"}
    </button>
  </section>;
}
