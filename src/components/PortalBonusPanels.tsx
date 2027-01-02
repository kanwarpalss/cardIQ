"use client";

import { useState, type ComponentProps, type ReactNode } from "react";
import { fmtINR, fmtNum, parseRupees } from "@/lib/format";
import {
  estimatePurchase, PORTAL_PURCHASE_LABELS, PORTAL_PURCHASE_TYPES, portalActivity, purchaseRate, purchaseRoom,
  type MonthUsage, type PortalPurchaseType,
} from "@/lib/voucher-limits/limits";
import type { LimitCard } from "@/lib/voucher-limits/load";
import type { VoucherLimitSpec } from "@/lib/voucher-limits/rules";
import { refreshVouchersAll, useVouchersAll } from "@/lib/vouchers-cache";
import { voucherWalletItems } from "@/lib/voucher-wallet";
import { Alert } from "./HideAlert";

// "This month" and "Room left" are the same picture twice: one headline, then
// one table whose rows are vouchers, flights and hotels, in rupees and bonus
// points. Everything else is folded.

export type CardMonth = { card: LimitCard; spec: VoucherLimitSpec; usage: MonthUsage };
export type BonusPanel = "month" | "room";
type ActivityRow = ReturnType<typeof portalActivity>[number];
type Charge = MonthUsage["charges"][number];

const field = "min-h-11 w-full rounded-lg border border-rim bg-surface px-3 py-2 text-sm text-mist";
const card = "overflow-hidden rounded-xl border border-rim bg-surface";
const summary = "cursor-pointer list-none hover:bg-raised [&::-webkit-details-marker]:hidden";
const numbers = "grid gap-2 px-3 text-sm sm:px-4";
/** Name, rupees, bonus points and an arrow. Unfolded lines sit under the same headings. */
const activityColumns = `${numbers} grid-cols-[minmax(0,1fr)_5.25rem_4.25rem_1rem] sm:grid-cols-[minmax(0,1fr)_7rem_6rem_1rem]`;
const roomColumns = `${numbers} grid-cols-[minmax(0,1fr)_5.25rem_4.25rem] sm:grid-cols-[minmax(0,1fr)_7rem_6rem]`;

/** Paise only when there are some: a statement line can be matched exactly. */
const exactRupees = (amount: number) =>
  "₹" + amount.toLocaleString("en-IN", Number.isInteger(amount) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dayLabel = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const plural = (n: number, noun: string) => `${fmtNum(n)} ${noun}${n === 1 ? "" : "s"}`;

export function Arrow({ className = "" }: { className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 16 16" className={`size-4 shrink-0 text-teal ${className}`} fill="none"
    stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="m4 6 4 4 4-4" /></svg>;
}

export function PortalSelect({ children, ...props }: Omit<ComponentProps<"select">, "className">) {
  return <span className="relative block min-w-0">
    <select {...props} className={`${field} h-11 appearance-none pr-9`}>{children}</select>
    <Arrow className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" />
  </span>;
}

export function PortalFold({ title, children }: { title: string; children: ReactNode }) {
  return <details className="group">
    <summary className={`${summary} flex min-h-12 items-center justify-between gap-3 px-3 text-sm font-medium text-teal sm:px-4`}>
      {title}<Arrow className="group-open:rotate-180" />
    </summary>
    <div className="space-y-3 px-3 pb-4 pt-1 text-sm sm:px-4">{children}</div>
  </details>;
}

export function PortalFolds({ children }: { children: ReactNode }) {
  return <div className={`${card} divide-y divide-wire`}>{children}</div>;
}

function Headline({ points, cap, label }: { points: number; cap: number; label: string }) {
  return <div className="rounded-xl border border-rim bg-sage p-4">
    <p className="tabular-nums"><strong className="text-3xl font-semibold">{fmtNum(points)}</strong> of {fmtNum(cap)}</p>
    <p className="text-sm">{label}</p>
    <div aria-hidden="true" className="mt-3 h-2 overflow-hidden rounded-full bg-surface">
      <div className="h-full rounded-full bg-teal" style={{ width: `${Math.min(100, points / cap * 100)}%` }} />
    </div>
  </div>;
}

function TableHead({ columns, labels }: { columns: string; labels: [string, string, string] }) {
  return <div className={`${columns} bg-raised py-2 font-medium`}>
    <span>{labels[0]}</span><span className="text-right">{labels[1]}</span><span className="whitespace-nowrap text-right">{labels[2]}</span>
  </div>;
}

function ChargeLine({ charge }: { charge: Charge }) {
  // Under Flights, "Flight" says nothing new, so the date leads instead.
  const name = charge.kind === "flight" || charge.kind === "hotel" ? null : charge.detail ?? charge.label;
  const when = dayLabel(charge.day), rate = `${charge.times}×`;
  return <li className={`${activityColumns} py-2`}>
    <div className="min-w-0">
      <span className="block break-words font-medium">{name ?? when}</span>
      <span className="block text-mist/85">{name ? `${when} · ${rate}` : rate}</span>
      {charge.refunded > 0 && <span className="block">{exactRupees(charge.refunded)} refunded</span>}
      {charge.note && <span className="block text-mist/85">{charge.note}</span>}
      {charge.granted < charge.bonus && <span className="block text-ruby">Limit cut {fmtNum(charge.bonus - charge.granted)} pts</span>}
    </div>
    <span className="text-right tabular-nums">{exactRupees(Math.round((charge.amount - charge.refunded) * 100) / 100)}</span>
    <span className="text-right tabular-nums">{fmtNum(charge.granted)}</span>
  </li>;
}

function ChargeLines({ charges }: { charges: Charge[] }) {
  return <ul className="divide-y divide-wire">{[...charges].reverse().map(charge => <ChargeLine key={charge.id} charge={charge} />)}</ul>;
}

function VoucherRedemptions({ ids, today, onOpenWallet }: { ids: string[]; today: string; onOpenWallet?: () => void }) {
  const { data, loading, error } = useVouchersAll();
  const strip = "flex flex-wrap items-center justify-between gap-x-4 border-t border-wire px-3 py-2 text-sm sm:px-4";
  if (data?.error || error) return <Alert id="vouchers-load" what="Wallet couldn’t be checked" className={strip}
    quiet={<>Your Wallet isn’t loaded. <button type="button" onClick={() => void refreshVouchersAll()}>Try again</button></>}>
    <span className="flex-1">Couldn’t check your Wallet.</span>
    <button type="button" className="min-h-11 rounded-lg border border-rim px-3 text-teal" onClick={() => void refreshVouchersAll()}>Retry</button>
  </Alert>;
  if (loading || !data) return <p role="status" className={strip}>Checking your Wallet…</p>;
  const matched = new Set(ids);
  const rows = voucherWalletItems(data.vouchers.filter(voucher => matched.has(voucher.id)), [], today);
  if (!rows.length) return null;
  const counts = new Map<string, number>();
  for (const row of rows) {
    const label = row.marked === "used" ? "marked used" : row.marked === "unused" ? "marked unused"
      : row.recorded === "used" ? "used" : row.recorded === "likely-used" ? "likely used"
        : row.expired ? "expired, full use not recorded" : row.recorded === "unknown" ? "with no use recorded"
          : row.recorded === "some-use" ? "partly used" : "likely partly used";
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  if (rows.length < ids.length) counts.set("not in Wallet", ids.length - rows.length);
  return <div className={strip}>
    <p><span className="font-medium">In your Wallet:</span> {[...counts].map(([label, count]) => `${fmtNum(count)} ${label}`).join(" · ")}</p>
    {onOpenWallet && <button type="button" className="min-h-11 font-medium text-teal underline" onClick={onOpenWallet}>Open Wallet →</button>}
  </div>;
}

function ActivityLine({ row, today, onOpenWallet }: { row: ActivityRow; today: string; onOpenWallet?: () => void }) {
  const [open, setOpen] = useState(false);
  const count = row.charges.length;
  const known = row.voucherCount ?? 0;
  const quantity = row.kind !== "voucher" ? plural(count, "purchase")
    : row.unmatched ? known ? `${fmtNum(known)} matched, others not` : `${plural(count, "purchase")}, voucher count unknown`
      : `${fmtNum(known)} bought`;
  const limited = row.charges.some(charge => charge.granted < charge.bonus);
  const line = <>
    <span className="min-w-0">
      <strong className="block font-semibold">{PORTAL_PURCHASE_LABELS[row.kind]}</strong>
      {count > 0 && <span className="block text-mist/85">{quantity}</span>}
      {limited && <span className="block text-ruby">Limit reached</span>}
    </span>
    <span className="text-right tabular-nums">{fmtINR(row.spent)}</span>
    <span className="text-right font-semibold tabular-nums">{fmtNum(row.bonus)}</span>
  </>;
  if (!count) return <div className={`${activityColumns} py-3 text-mist/85`}>{line}</div>;
  return <details className="group" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className={`${summary} ${activityColumns} py-3`}>{line}<Arrow className="mt-0.5 group-open:rotate-180" /></summary>
    {open && <div className="border-t border-wire bg-raised/50">
      <ChargeLines charges={row.charges} />
      {!!row.walletIds?.length && <VoucherRedemptions ids={row.walletIds} today={today} onOpenWallet={onOpenWallet} />}
    </div>}
  </details>;
}

/** On a laptop the headline sits beside the table, so no row runs the full width. */
function Layout({ headline, children }: { headline: ReactNode; children: ReactNode }) {
  return <div className="grid items-start gap-3 lg:grid-cols-[17rem_minmax(0,1fr)]">
    {headline}<div className="min-w-0 space-y-3">{children}</div>
  </div>;
}

export function PortalActivity({ item, today, onOpenWallet }: { item: CardMonth; today: string; onOpenWallet?: () => void }) {
  const { usage } = item;
  const other = usage.charges.filter(c => !PORTAL_PURCHASE_TYPES.some(kind => kind === c.kind));
  const otherBonus = other.reduce((sum, c) => sum + c.granted, 0);
  const looseRefunds = item.card.looseRefunds.filter(r => r.day.startsWith(`${usage.month}-`));
  return <Layout headline={<Headline points={usage.total.used} cap={usage.total.cap} label="Estimated bonus points earned" />}>
    <div className={`${card} divide-y divide-wire`}>
      <TableHead columns={activityColumns} labels={["Purchase", "Spent", "Bonus pts"]} />
      {portalActivity(usage).map(row => <ActivityLine key={row.kind} row={row} today={today} onOpenWallet={onOpenWallet} />)}
      {otherBonus > 0 && <details className="group bg-raised/50">
        <summary className={`${summary} flex min-h-11 items-center justify-between gap-2 px-3 text-sm sm:px-4`}>
          <span>Plus {fmtNum(otherBonus)} pts from {[...new Set(other.filter(c => c.granted > 0).map(c => c.label))].join(", ")}</span>
          <Arrow className="group-open:rotate-180" />
        </summary>
        <ChargeLines charges={other} />
      </details>}
    </div>
    {looseRefunds.length > 0 && <PortalFolds><PortalFold title="Unmatched refunds">
      <ul className="space-y-1">{looseRefunds.map(refund => <li key={refund.id} className="flex justify-between gap-3">
        <span>{refund.label} · {dayLabel(refund.day)}</span><span className="tabular-nums">{exactRupees(refund.amount)}</span>
      </li>)}</ul>
    </PortalFold></PortalFolds>}
  </Layout>;
}

function Calculator({ spec, usage, today, amount, onAmount }: {
  spec: VoucherLimitSpec; usage: MonthUsage; today: string; amount: string; onAmount: (amount: string) => void;
}) {
  const [kind, setKind] = useState<PortalPurchaseType>("voucher");
  const paise = parseRupees(amount);
  const invalid = amount.trim() !== "" && paise == null;
  const estimate = paise != null ? estimatePurchase(spec, usage, paise / 100, today, kind) : null;
  return <>
    <div className="grid grid-cols-2 gap-2">
      <label className="space-y-1"><span className="block font-medium">Buying</span>
        <PortalSelect value={kind} onChange={event => setKind(event.target.value as PortalPurchaseType)}>
          {PORTAL_PURCHASE_TYPES.map(type => <option key={type} value={type}>{PORTAL_PURCHASE_LABELS[type]}</option>)}
        </PortalSelect>
      </label>
      <label className="space-y-1"><span className="block font-medium">Amount (₹)</span>
        <input inputMode="decimal" autoComplete="off" value={amount} onChange={event => onAmount(event.target.value)}
          aria-invalid={invalid} className={`${field} h-11 tabular-nums`} />
      </label>
    </div>
    {invalid && <p role="alert" className="text-ruby">Enter an amount like 10,000.</p>}
    {estimate && <div role="status" className="rounded-lg bg-raised p-3">
      <p><strong className="text-base">About {fmtNum(estimate.total)} points</strong>, {fmtNum(estimate.bonus)} of them bonus</p>
      <p>{[
        estimate.spend.fullRate > 0 && `${exactRupees(estimate.spend.fullRate)} at ${purchaseRate(spec, kind)}×`,
        estimate.spend.partialRate > 0 && `${exactRupees(estimate.spend.partialRate)} with a partial bonus`,
        estimate.spend.baseRate > 0 && `${exactRupees(estimate.spend.baseRate)} at the ordinary rate`,
        estimate.spend.noPoints > 0 && `${exactRupees(estimate.spend.noPoints)} earns no points`,
      ].filter(Boolean).join(" · ")}</p>
      {kind === "voucher" && <p className="mt-1">No bonus on {spec.except}.</p>}
    </div>}
  </>;
}

export function PortalRoomLeft({ item, today, resets, amount, onAmount, children }: {
  item: CardMonth; today: string;
  /** The day the limits start again, or null for a month that is over. */
  resets: string | null;
  amount: string; onAmount: (amount: string) => void; children?: ReactNode;
}) {
  const { spec, usage } = item;
  const rooms = PORTAL_PURCHASE_TYPES.map(type => ({ type, rate: purchaseRate(spec, type), ...purchaseRoom(spec, usage, today, type) }));
  const left = usage.total.cap - usage.total.used;
  return <Layout headline={<Headline points={left} cap={usage.total.cap}
    label={resets ? `Bonus points left until ${resets}` : "Bonus points left unused"} />}>
    <div className={`${card} divide-y divide-wire`}>
      <TableHead columns={roomColumns} labels={["At full bonus", "Spend left", "Bonus pts"]} />
      {rooms.map(room => <div key={room.type} className={`${roomColumns} py-3`}>
        <span className="min-w-0">
          <strong className="block font-semibold">{PORTAL_PURCHASE_LABELS[room.type]}</strong>
          <span className="block text-mist/85">{room.rate}×{room.type === "voucher" && usage.voucher ? `, up to ${fmtNum(usage.voucher.cap)} pts` : " points"}</span>
        </span>
        <span className="text-right font-semibold tabular-nums">{fmtINR(room.rupees)}</span>
        <span className="text-right tabular-nums">{fmtNum(room.points)}</span>
      </div>)}
      {left > 0 && <p className="bg-raised/50 px-3 py-2 text-sm sm:px-4">Don’t add these up: all three use the same {fmtNum(left)} points.</p>}
    </div>
    <PortalFolds>
      {resets && usage.dailyCap && <PortalFold title="Today’s limit">
        <p><strong>{fmtNum(usage.byDay[today] ?? 0)} of {fmtNum(usage.dailyCap)}</strong> bonus points earned today. Spend left today at full bonus:</p>
        <dl className="divide-y divide-wire">
          {rooms.map(room => <div key={room.type} className="flex justify-between gap-2 py-2">
            <dt>{PORTAL_PURCHASE_LABELS[room.type]}</dt><dd className="font-semibold tabular-nums">{fmtINR(room.todayRupees)}</dd>
          </div>)}
        </dl>
      </PortalFold>}
      {resets && <PortalFold title="Check a purchase">
        <Calculator spec={spec} usage={usage} today={today} amount={amount} onAmount={onAmount} />
      </PortalFold>}
      {children}
    </PortalFolds>
  </Layout>;
}
