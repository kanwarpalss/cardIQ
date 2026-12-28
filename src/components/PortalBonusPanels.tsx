"use client";

import { useState, type ComponentProps } from "react";
import { fmtNum, parseRupees } from "@/lib/format";
import {
  estimatePurchase, PORTAL_PURCHASE_LABELS, PORTAL_PURCHASE_TYPES, portalActivity, purchaseRate, purchaseRoom,
  type MonthUsage, type PortalPurchaseType,
} from "@/lib/voucher-limits/limits";
import type { LimitCard } from "@/lib/voucher-limits/load";
import type { VoucherLimitSpec } from "@/lib/voucher-limits/rules";
import { refreshVouchersAll, useVouchersAll } from "@/lib/vouchers-cache";
import { voucherWalletItems } from "@/lib/voucher-wallet";

export type CardMonth = { card: LimitCard; spec: VoucherLimitSpec; usage: MonthUsage };
export type BonusPanel = "month" | "room";
type ActivityRow = ReturnType<typeof portalActivity>[number];
const field = "min-h-11 w-full rounded-lg border border-rim bg-surface px-3 py-2 text-sm text-mist";
const chevron = <span aria-hidden="true" className="group-open:rotate-180">▾</span>;
export const bonusRupees = (amount: number) => "₹" + amount.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const dayLabel = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const plural = (n: number, noun: string) => `${fmtNum(n)} ${noun}${n === 1 ? "" : "s"}`;

export function PortalSelect({ children, ...props }: Omit<ComponentProps<"select">, "className">) {
  return <span className="relative block min-w-0">
    <select {...props} className={`${field} h-11 appearance-none pr-8`}>{children}</select>
    <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-3 flex items-center">⌄</span>
  </span>;
}

function PurchaseDetails({ charges }: { charges: MonthUsage["charges"] }) {
  return <ul className="divide-y divide-wire text-sm">
    {[...charges].reverse().map(charge => <li key={charge.id} className="flex justify-between gap-3 py-2">
      <div className="min-w-0">
        <strong className="break-words">{charge.detail ?? charge.label}</strong>
        <p>{dayLabel(charge.day)} · {charge.times}×</p>
        {charge.refunded > 0 && <p>{bonusRupees(charge.refunded)} refunded</p>}
        {charge.note && <p className="text-mist/85">{charge.note}</p>}
        {charge.granted < charge.bonus && <p className="text-ruby">Limit cut {fmtNum(charge.bonus - charge.granted)} bonus points</p>}
      </div>
      <div className="shrink-0 text-right tabular-nums">
        <strong>{bonusRupees(Math.round((charge.amount - charge.refunded) * 100) / 100)}</strong>
        <p>{fmtNum(charge.granted)} bonus pts</p>
      </div>
    </li>)}
  </ul>;
}

function VoucherRedemptions({ ids, today, onOpenWallet }: { ids: string[]; today: string; onOpenWallet?: () => void }) {
  const { data, loading, error } = useVouchersAll();
  if (data?.error || error) return <div role="alert" className="flex flex-wrap items-center gap-2">
    Couldn’t check redemptions.
    <button type="button" className="min-h-11 rounded-lg border border-rim px-3 text-teal" onClick={() => void refreshVouchersAll()}>Retry</button>
  </div>;
  if (loading || !data) return <p role="status">Checking Wallet…</p>;
  const matched = new Set(ids);
  const rows = voucherWalletItems(data.vouchers.filter(voucher => matched.has(voucher.id)), [], today);
  if (!rows.length) return null;
  const statusCounts = new Map<string, number>();
  for (const row of rows) {
    const label = row.marked === "used" ? "marked used" : row.marked === "unused" ? "marked unused"
      : row.recorded === "used" ? "fully used in the ledger" : row.recorded === "likely-used" ? "likely fully used"
        : row.expired ? "expired without full use recorded" : row.recorded === "unknown" ? "with no redemption recorded"
          : row.recorded === "some-use" ? "partly used in the ledger" : "likely partly used";
    statusCounts.set(label, (statusCounts.get(label) ?? 0) + 1);
  }
  return <div className="mt-2 border-t border-wire pt-2">
    <p className="font-medium">Current Wallet status</p>
    <p>{[...statusCounts].map(([label, count]) => `${fmtNum(count)} ${label}`).join(" · ")}</p>
    {rows.length < ids.length && <p>Some matched vouchers are unavailable in Wallet.</p>}
    {onOpenWallet && <button type="button" className="min-h-11 font-medium text-teal underline" onClick={onOpenWallet}>Open Wallet →</button>}
  </div>;
}

function ActivityLine({ row, today, onOpenWallet }: { row: ActivityRow; today: string; onOpenWallet?: () => void }) {
  const [open, setOpen] = useState(false);
  const count = row.charges.length;
  const known = row.voucherCount ?? 0;
  const quantity = !count ? "None recorded" : row.kind !== "voucher" ? plural(count, "purchase")
    : row.unmatched ? known ? `${known} matched · some counts unknown` : `${plural(count, "purchase")} · voucher count unknown`
      : `${fmtNum(known)} bought`;
  const line = <>
    <span className="min-w-0"><strong className="block">{PORTAL_PURCHASE_LABELS[row.kind]}</strong><span className="block text-sm text-mist/85">{quantity}</span></span>
    <span className="text-right tabular-nums">{count ? bonusRupees(row.spent) : "—"}</span>
    <span className="text-right tabular-nums">{count ? fmtNum(row.bonus) : "—"}</span>
  </>;
  const columns = "grid min-h-14 grid-cols-[minmax(0,1fr)_minmax(4.625rem,0.55fr)_minmax(3.25rem,0.43fr)_1rem] items-start gap-2 px-3 py-2 text-sm sm:px-4";
  if (!count) return <div className={columns}>{line}</div>;
  return <details className="group" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className={`${columns} cursor-pointer list-none hover:bg-raised [&::-webkit-details-marker]:hidden`}>
      {line}{chevron}
    </summary>
    {open && <div className="border-t border-wire bg-raised/50 px-3 py-2 text-sm sm:px-4">
      <PurchaseDetails charges={row.charges} />
      {!!row.walletIds?.length && <VoucherRedemptions ids={row.walletIds} today={today} onOpenWallet={onOpenWallet} />}
    </div>}
  </details>;
}

export function PortalActivity({ item, today, onOpenWallet }: { item: CardMonth; today: string; onOpenWallet?: () => void }) {
  const { usage, card } = item;
  const rows = portalActivity(usage);
  const other = usage.charges.filter(c => !PORTAL_PURCHASE_TYPES.some(kind => kind === c.kind));
  const otherBonus = other.reduce((sum, c) => sum + c.granted, 0);
  const looseRefunds = card.looseRefunds.filter(r => r.day.startsWith(`${usage.month}-`));
  return <div className="space-y-3">
    <div className="rounded-xl border border-rim bg-sage px-4 py-3">
      <p className="tabular-nums text-2xl font-semibold">{fmtNum(usage.total.used)} <span className="text-lg font-medium">/ {fmtNum(usage.total.cap)}</span></p>
      <p className="text-sm">Estimated bonus points used</p>
      {otherBonus > 0 && <details className="mt-2 text-sm">
        <summary className="min-h-11 cursor-pointer content-center text-teal">Includes {fmtNum(otherBonus)} pts from other portal purchases</summary>
        <PurchaseDetails charges={other} />
      </details>}
    </div>
    <div className="divide-y divide-wire overflow-hidden rounded-xl border border-rim bg-surface">
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(4.625rem,0.55fr)_minmax(3.25rem,0.43fr)_1rem] gap-2 bg-raised px-3 py-2 text-sm font-medium sm:px-4">
        <span>Purchase</span><span className="text-right">Spent</span><span className="text-right">Bonus pts</span>
      </div>
      {rows.map(row => <ActivityLine key={row.kind} row={row} today={today} onOpenWallet={onOpenWallet} />)}
    </div>
    {looseRefunds.length > 0 && <details className="disclosure-panel">
      <summary className="min-h-11">Unmatched refunds <span aria-hidden="true">▾</span></summary>
      <ul className="space-y-1 text-sm">{looseRefunds.map(refund =>
        <li key={refund.id}>{dayLabel(refund.day)} · {refund.label} · {bonusRupees(refund.amount)}</li>)}</ul>
    </details>}
  </div>;
}

export function PortalRoomLeft({ item, today, current, amount, onAmount }: {
  item: CardMonth; today: string; current: boolean; amount: string; onAmount: (amount: string) => void;
}) {
  const { spec, usage } = item;
  const [kind, setKind] = useState<PortalPurchaseType>("voucher");
  const rooms = PORTAL_PURCHASE_TYPES.map(type => ({ type, ...purchaseRoom(spec, usage, today, type) }));
  const paise = parseRupees(amount);
  const estimate = current && paise != null ? estimatePurchase(spec, usage, paise / 100, today, kind) : null;
  const dailyUsed = usage.byDay[today] ?? 0;
  const sharedLeft = usage.total.cap - usage.total.used;
  return <div className="space-y-3">
    <div className="rounded-xl border border-rim bg-sage px-4 py-3">
      <p className="tabular-nums text-2xl font-semibold">{fmtNum(sharedLeft)}</p>
      <p className="text-sm">{current ? "Bonus points left this month" : "Unused bonus points in this month"}</p>
    </div>
    <section aria-label="Spend at the full bonus rate" className="rounded-xl border border-rim bg-surface px-4 py-3">
      <h3 className="font-semibold">{current ? "Spend left at the full bonus rate" : "Spend that could have earned the full bonus"}</h3>
      <dl className="mt-1 divide-y divide-wire text-sm">
        {rooms.map(room => <div key={room.type} className="flex justify-between gap-2 py-2">
          <dt>{PORTAL_PURCHASE_LABELS[room.type]}</dt><dd className="font-semibold tabular-nums">{bonusRupees(room.rupees)}</dd>
        </div>)}
      </dl>
      <p className="text-sm text-mist/85">These amounts share one monthly limit.</p>
    </section>
    {current && <details className="disclosure-panel">
      <summary className="min-h-11">{usage.dailyCap ? "Today’s limits and calculator" : "Check a purchase amount"} <span aria-hidden="true">▾</span></summary>
      <div className="space-y-3 text-sm">
        {usage.dailyCap && <>
          <p><strong>{fmtNum(dailyUsed)} / {fmtNum(usage.dailyCap)}</strong> shared bonus points used today</p>
          <dl className="divide-y divide-wire">
            {rooms.map(room => <div key={room.type} className="flex justify-between gap-2 py-2">
              <dt>{PORTAL_PURCHASE_LABELS[room.type]} at full bonus today</dt><dd className="font-semibold tabular-nums">{bonusRupees(room.todayRupees)}</dd>
            </div>)}
          </dl>
        </>}
        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1"><span className="block font-medium">Purchase type</span>
            <PortalSelect value={kind} onChange={event => setKind(event.target.value as PortalPurchaseType)}>
              {PORTAL_PURCHASE_TYPES.map(type => <option key={type} value={type}>{PORTAL_PURCHASE_LABELS[type]}</option>)}
            </PortalSelect>
          </label>
          <label className="space-y-1"><span className="block font-medium">Amount (₹)</span>
            <input inputMode="decimal" autoComplete="off" value={amount} onChange={event => onAmount(event.target.value)}
              aria-invalid={amount.trim() !== "" && paise == null} className={`${field} tabular-nums`} />
          </label>
        </div>
        {estimate ? <div role="status" className="rounded-lg bg-raised p-3">
          <p><strong>{fmtNum(estimate.total)} estimated points</strong> · {fmtNum(estimate.bonus)} bonus</p>
          <p>{[
            estimate.spend.fullRate > 0 && `${bonusRupees(estimate.spend.fullRate)} at ${purchaseRate(spec, kind)}×`,
            estimate.spend.partialRate > 0 && `${bonusRupees(estimate.spend.partialRate)} with a partial bonus`,
            estimate.spend.baseRate > 0 && `${bonusRupees(estimate.spend.baseRate)} at the ordinary rate`,
            estimate.spend.noPoints > 0 && `${bonusRupees(estimate.spend.noPoints)} earns no points`,
          ].filter(Boolean).join(" · ")}</p>
          {kind === "voucher" && <p className="mt-1">No bonus on {spec.except}.</p>}
        </div> : <p>Enter the purchase amount to estimate points.</p>}
      </div>
    </details>}
  </div>;
}
