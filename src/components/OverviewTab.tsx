"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { isMissingTableError } from "@/lib/supabase/errors";
import { useTransactionsAll } from "@/lib/transactions-cache";
import { CARD_REGISTRY } from "@/lib/cards/registry";
import { fmtINR, fmtNum, fmtDate } from "@/lib/format";
import {
  latestBalanceByCard, expiryState,
  type RewardBalanceRow, type LoyaltyRow,
} from "@/lib/perks";
import { CardFace } from "./CardVisual";
import MissingTableNotice from "./MissingTableNotice";
import { VoucherRoomLine } from "./VoucherRoom";
import { loadDeals } from "@/lib/deals/load";
import { rankLive, scoreWallet } from "@/lib/deals/status";
import { figureOf, kindLine, timeLeft } from "@/lib/deals/display";
import type { StoredDeal } from "@/lib/deals/types";
import { PROGRAMS } from "@/lib/transfer-partners/programs";

type Txn = {
  id: string; card_last4: string; amount_inr: number;
  original_currency: string | null;
  merchant: string | null; category: string | null;
  txn_at: string; txn_type: "debit" | "credit";
};
type CardRow = { id: string; last4: string; nickname: string | null; product_key: string; anniversary_date: string | null };
type AllData = { transactions: Txn[]; cards: CardRow[]; last_sync: string | null };

const cardLabel = (c: CardRow) =>
  c.nickname || CARD_REGISTRY[c.product_key]?.display_name || c.product_key;

function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
}

export default function OverviewTab({
  onOpenSpend, onNavigate,
}: {
  onOpenSpend: (last4: string) => void;
  /** `sub` deep-links into a tab's inner section (Redemptions only, today). */
  onNavigate: (tab: string, sub?: string) => void;
}) {
  const supabase = createClient();
  const { data: rawAllData, loading } = useTransactionsAll();
  const allData = rawAllData as AllData | null;
  const [rewards, setRewards] = useState<RewardBalanceRow[]>([]);
  const [loyalty, setLoyalty] = useState<LoyaltyRow[]>([]);
  const [migrationNeeded, setMigrationNeeded] = useState(false);
  // `now` captured with the data so ranking stays a pure render.
  const [deals, setDeals] = useState<{ list: StoredDeal[]; now: number } | null>(null);

  useEffect(() => {
    (async () => {
      const [rewardRes, loyaltyRes] = await Promise.all([
        supabase.from("reward_balances").select("*"),
        supabase.from("loyalty_accounts").select("*"),
      ]);
      if (rewardRes.error || loyaltyRes.error) {
        const missing = [rewardRes.error, loyaltyRes.error]
          .some((e) => isMissingTableError(e));
        setMigrationNeeded(missing);
      }
      setRewards((rewardRes.data as RewardBalanceRow[]) ?? []);
      setLoyalty((loyaltyRes.data as LoyaltyRow[]) ?? []);
    })();
    loadDeals().then((d) => setDeals({ list: d.deals, now: Date.now() }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── This-month aggregates (INR + foreign converted at txn-date rate,
  //    mirrors SpendTab's convention) ────────────────────────────────────
  const month = useMemo(() => {
    const txns = allData?.transactions ?? [];
    const now = new Date();
    const startMs = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    const inThisMonth = txns.filter((t) => {
      const at = new Date(t.txn_at).getTime();
      return at >= startMs && at <= now.getTime() && Number.isFinite(Number(t.amount_inr)) && Number(t.amount_inr) >= 0;
    });
    const debits = inThisMonth.filter((t) => t.txn_type === "debit");
    const credits = inThisMonth.filter((t) => t.txn_type === "credit");
    const perCard: Record<string, number> = {};
    for (const t of debits) perCard[t.card_last4] = (perCard[t.card_last4] || 0) + Number(t.amount_inr);
    return {
      spend: debits.reduce((s, t) => s + Number(t.amount_inr), 0),
      refunds: credits.reduce((s, t) => s + Number(t.amount_inr), 0),
      count: inThisMonth.length,
      perCard,
    };
  }, [allData]);

  const latestBalances = useMemo(() => latestBalanceByCard(rewards), [rewards]);
  const sortedLoyalty = useMemo(() => {
    const order = { airline: 0, hotel: 1, other: 2 } as const;
    return [...loyalty].sort((a, b) => order[a.program_type] - order[b.program_type]);
  }, [loyalty]);

  const cards = allData?.cards ?? [];
  // Ranked exactly as Rewards → Live deals ranks them; "not for your cards"
  // left out — Home shows only what he can act on.
  const topDeals = useMemo(() => {
    if (!deals) return [];
    const wallet = scoreWallet((allData?.cards ?? []).map((c) => c.product_key)).cards;
    const today = new Date(deals.now).toLocaleDateString("en-CA");
    return rankLive(deals.list, wallet, today).filter((r) => r.assessment.reach !== "not_yours");
  }, [deals, allData]);
  const monthName = new Date().toLocaleDateString("en-IN", { month: "long", year: "numeric" });

  if (loading) {
    return <div className="flex items-center justify-center py-24 text-mist/60 text-sm">Loading your overview…</div>;
  }

  return (
    <div className="home-overview max-w-6xl mx-auto px-6 py-8 space-y-5 pb-6">

      {/* ── Greeting + hero ─────────────────────────────────────────────── */}
      <div className="overview-intro">
        <div>
          <p className="eyebrow mb-2">THE BIG PICTURE</p>
          <h1 className="font-serif text-3xl font-semibold text-mist">{greeting()}, KP</h1>
          <p className="text-sm text-mist/60 mt-1">
            Spend, rewards and the essentials.
            {allData?.last_sync && (
              <span className="text-mist/45"> · synced {new Date(allData.last_sync).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</span>
            )}
          </p>
        </div>

      </div>

      {/* ── Hero stats ──────────────────────────────────────────────────── */}
        <section className="home-month" aria-label="Monthly spending">
          <div>
          <p className="spend-hero-label">Spent this month · {monthName}</p>
          <div className="home-month-amount">{fmtINR(month.spend)}</div>
          <span className="text-xs">{fmtNum(month.count)} transaction{month.count === 1 ? "" : "s"}</span>
          </div>
          <div className="home-month-support">
            <div><small>Refunded</small><strong>{fmtINR(month.refunds)}</strong></div>
            <div><small>Cards</small><strong>{fmtNum(cards.length)}</strong></div>
            <button onClick={() => onNavigate("Spend")}>Explore spending ↗</button>
          </div>
        </section>

      <VoucherRoomLine onOpen={() => onNavigate("Vouchers", "limits")} />

      {/* ── Card tiles ──────────────────────────────────────────────────── */}
      <section className="space-y-3">
        <div className="section-heading">
          <div><h2 className="font-serif text-lg font-semibold text-mist">Your wallet</h2><p className="text-xs text-mist/60 mt-1">Spent this month · select a card to explore</p></div>
          <button onClick={() => cards.length ? onNavigate("Spend", "cards") : onNavigate("Cards")}
            className="text-xs text-mist/60 hover:text-gold transition-colors">{cards.length ? "Card years & statement months →" : "Manage cards →"}</button>
        </div>

        {cards.length === 0 ? (
          <EmptyPanel
            title="No cards yet"
            body="Add your first card to see its spending and saved rewards."
            cta="Add a card →" onClick={() => onNavigate("Cards")} />
        ) : (
            <div className="home-wallet" aria-label="Card spending this month">
              {cards.map(c => {
                const spec = CARD_REGISTRY[c.product_key];
                return <button type="button" key={c.id} className="home-wallet-row" onClick={() => onOpenSpend(c.last4)}>
                  <span className="home-wallet-art"><CardFace productKey={c.product_key} /></span>
                  <span className="home-wallet-identity"><strong>{cardLabel(c)}</strong><small>{spec?.issuer || "Card"} · ••{c.last4}</small></span>
                  <span className="home-wallet-spend">{fmtINR(month.perCard[c.last4] || 0)}<span aria-hidden="true">↗</span></span>
                </button>;
              })}
            </div>
        )}
      </section>

      {/* ── Holistic panels: rewards / deals / loyalty ──────────────────── */}
      {migrationNeeded && <MissingTableNotice feature="Rewards & Loyalty" />}

      <div className="overview-panels grid lg:grid-cols-3 gap-4 items-start">

        {/* Rewards */}
        <Panel title="Reward balances" onOpen={() => onNavigate("Redemptions", "points")}>
          {latestBalances.size === 0 ? (
            <PanelEmpty body="Track your point balances per card — enter them once, update whenever." cta="Add a balance →" onClick={() => onNavigate("Redemptions", "points")} />
          ) : (
            <ul className="space-y-3">
              {cards.filter((c) => latestBalances.has(c.id)).map((c) => {
                const b = latestBalances.get(c.id)!;
                const stale = expiryState(b.as_of, 0); // reuse: 'expired' = in the past
                const days = stale.kind === "expired" ? stale.days : 0;
                return (
                  <li key={c.id} className="flex items-baseline justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm text-mist/85 truncate">{cardLabel(c)}</div>
                      <div className="text-xs text-mist/50">{b.program}</div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-serif text-lg font-semibold text-gold tabular-nums">{fmtNum(Number(b.balance))}</div>
                      <div className={`text-2xs ${days > 45 ? "text-amber" : "text-mist/45"}`}>
                        as of {fmtDate(b.as_of)}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>

        {/* Live deals */}
        <Panel title="Live deals" onOpen={() => onNavigate("Redemptions", "deals")}>
          {topDeals.length === 0 ? (
            <PanelEmpty body="Points sales and transfer bonuses for your cards, checked every morning — or add one you've spotted."
              cta="See deals →" onClick={() => onNavigate("Redemptions", "deals")} />
          ) : (
            <ul className="space-y-3">
              {topDeals.slice(0, 4).map(({ d, assessment: a }) => {
                const fig = figureOf(d);
                const time = timeLeft(a, d);
                return (
                  <li key={d.id} className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm text-mist/85 truncate">{PROGRAMS[d.program].name}</div>
                      <div className="text-xs text-mist/50 truncate">{kindLine(d)}</div>
                    </div>
                    <div className="text-right shrink-0">
                      {fig && <div className="text-sm font-semibold text-gold tabular-nums">{fig.big} {fig.small}</div>}
                      <div className={`text-2xs ${time.urgent ? "text-ruby font-semibold" : "text-mist/45"}`}>{time.text}</div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>

        {/* Loyalty */}
        <Panel title="Loyalty status" onOpen={() => onNavigate("Redemptions", "miles")}>
          {sortedLoyalty.length === 0 ? (
            <PanelEmpty body="Airline and hotel statuses in one place — tiers, points, expiry dates." cta="Add a program →" onClick={() => onNavigate("Redemptions", "miles")} />
          ) : (
            <ul className="space-y-3">
              {sortedLoyalty.slice(0, 5).map((l) => {
                const tierExp = expiryState(l.tier_expires_on);
                return (
                  <li key={l.id} className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm text-mist/85 truncate">
                        <span className="mr-1.5">{l.program_type === "airline" ? "✈" : l.program_type === "hotel" ? "⌂" : "◆"}</span>
                        {l.program_name}
                      </div>
                      {l.points_balance !== null && (
                        <div className="text-xs text-mist/50 tabular-nums">{fmtNum(Number(l.points_balance))} pts</div>
                      )}
                    </div>
                    {l.tier && (
                      <span className={`shrink-0 text-2xs px-2 py-0.5 rounded-full border font-medium ${
                        tierExp.kind === "expired"
                          ? "border-ruby/40 text-ruby bg-ruby/10"
                          : "border-gold/40 text-gold bg-gold/10"
                      }`}>
                        {l.tier}{tierExp.kind === "expired" ? " · expired" : ""}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}

// ── Local pieces ──────────────────────────────────────────────────────────────

function Panel({ title, onOpen, children }: { title: string; onOpen: () => void; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-rim bg-surface p-5 shadow-card">
      <div className="flex items-center justify-between mb-4">
        <h3 className="font-serif text-base font-semibold text-mist">{title}</h3>
        <button onClick={onOpen} className="text-xs text-mist/60 hover:text-gold transition-colors">Open →</button>
      </div>
      {children}
    </section>
  );
}

function PanelEmpty({ body, cta, onClick }: { body: string; cta: string; onClick: () => void }) {
  return (
    <div className="text-sm text-mist/60 leading-relaxed">
      {body}
      <button onClick={onClick} className="block mt-3 text-gold hover:text-gold/80 font-medium transition-colors">{cta}</button>
    </div>
  );
}

function EmptyPanel({ title, body, cta, onClick }: { title: string; body: string; cta: string; onClick: () => void }) {
  return (
    <div className="rounded-2xl border border-rim bg-surface p-8 shadow-card text-center">
      <div className="font-serif text-lg font-semibold text-mist mb-1">{title}</div>
      <p className="text-sm text-mist/60 mb-4">{body}</p>
      <button onClick={onClick}
        className="bg-gold-shimmer text-ink px-5 py-2 rounded-xl text-sm font-semibold shadow-glow-gold hover:opacity-90 transition-all">
        {cta}
      </button>
    </div>
  );
}
