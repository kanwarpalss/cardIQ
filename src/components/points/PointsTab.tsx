"use client";

// Points: Plan, Transfer map, My points and Deals. This file loads what they
// share and holds what survives moving between them; each tab only draws.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { mergeBook } from "@/lib/award-prices/book";
import { placeName } from "@/lib/award-prices/places";
import { loadRuns, loadSavedPrices, pricesHealth, type PriceRun, type SavedPrice } from "@/lib/award-prices/saved";
import { SEED } from "@/lib/award-prices/seed";
import { loadDeals, type DealsData } from "@/lib/deals/load";
import { emailState, type LockedStatement } from "@/lib/points/accounts";
import { planOffers, scoreCards, sortOffers } from "@/lib/points/offers";
import { isText, useRemembered } from "@/lib/points/remembered";
import type { PointsRoute, PointsView, Trip } from "@/lib/points/trip";
import { familyNames, mapCards, planWallet, pointsCards, ratesChangeAhead } from "@/lib/points/wallet";
import { loadRedemptions, type RedemptionsData } from "@/lib/redemptions-data";
import { createClient } from "@/lib/supabase/client";
import { partnerAccounts, type PartnerExpiry } from "@/lib/transfer-partners/partner-holdings";
import type { ProgramKey } from "@/lib/transfer-partners/programs";
import AccountSheet from "./AccountSheet";
import Deals from "./Deals";
import MyPoints, { type EmailState } from "./MyPoints";
import PartnerSheet from "./PartnerSheet";
import Plan from "./Plan";
import { removeDeal, saveDeal } from "./saves";
import TransferMap from "./TransferMap";
import { Toast, Warn } from "./ui";
import { usePriceCheck } from "./usePriceCheck";
import "./points.css";

const TABS = [["plan", "Plan"], ["map", "Transfer map"], ["accounts", "My points"], ["deals", "Deals"]] as const;
const HOME = "BLR";
const NONE: never[] = [];

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { cache: "no-store", signal });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res.json() as Promise<T>;
}

type Core = { data: RedemptionsData; expiries: PartnerExpiry[]; expiriesFailed: boolean; now: Date };
type Prices = { saved: SavedPrice[]; runs: PriceRun[]; failed: boolean };

export default function PointsTab({ route, onRoute, onNavigate, onExpiringChange }: {
  route: PointsRoute;
  onRoute: (route: PointsRoute) => void;
  onNavigate: (tab: string, sub?: string) => void;
  /** Keeps the menu's badge in step after an edit here. */
  onExpiringChange: () => void;
}) {
  const [core, setCore] = useState<Core | null>(null);
  const [coreFailed, setCoreFailed] = useState(false);
  const [prices, setPrices] = useState<Prices | null>(null);
  const [deals, setDeals] = useState<DealsData | null>(null);
  const [statements, setStatements] = useState<LockedStatement[]>([]);
  const [email, setEmail] = useState<EmailState>(null);
  const [home, setHome] = useRemembered("from", HOME, isText);
  const [marked, setMarked] = useState<ProgramKey | null>(null);
  const [sheet, setSheet] = useState<ProgramKey | null>(null);
  const [adding, setAdding] = useState<{ first: ProgramKey | null } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const reloadCore = useCallback(async () => {
    try {
      const [data, mail] = await Promise.all([
        loadRedemptions(),
        getJson<{ expiries: PartnerExpiry[] }>("/api/rewards/partner-expiries").catch(() => null),
      ]);
      if (data.error) throw new Error(data.error);
      setCore((old) => ({ data, expiries: mail?.expiries ?? old?.expiries ?? [], expiriesFailed: !mail, now: new Date() }));
      setCoreFailed(false);
    } catch (e) {
      console.error("[points] balances", e);
      setCoreFailed(true);
    }
  }, []);
  const reloadPrices = useCallback(async () => {
    try {
      const sb = createClient();
      const [saved, runs] = await Promise.all([loadSavedPrices(sb), loadRuns(sb)]);
      setPrices({ saved, runs, failed: false });
    } catch (e) {
      console.error("[points] prices", e);
      setPrices((old) => ({ saved: old?.saved ?? [], runs: old?.runs ?? [], failed: true }));
    }
  }, []);
  const reloadDeals = useCallback(async () => {
    const next = await loadDeals().catch((e): DealsData => ({ deals: [], runs: [], tableMissing: false, error: e instanceof Error ? e.message : "failed" }));
    if (next.error) console.error("[points] deals", next.error);
    // A failed refresh keeps what was on screen; the warning says it failed.
    setDeals((old) => (next.error && !next.deals.length && old ? { ...old, error: next.error } : next));
  }, []);
  // Looking for new statements searches the mailbox, so it waits until My points is opened.
  const reloadMail = useCallback(async () => {
    const [locked, daily] = await Promise.all([
      getJson<{ statements: LockedStatement[] }>("/api/rewards/statement-balance").catch(() => null),
      getJson<{ report: Parameters<typeof emailState>[0] }>("/api/rewards/automation").catch(() => null),
    ]);
    if (locked) setStatements(locked.statements);
    if (daily) setEmail(emailState(daily.report, new Date()));
  }, []);

  useEffect(() => { void reloadCore(); void reloadPrices(); void reloadDeals(); }, [reloadCore, reloadPrices, reloadDeals]);
  const askedMail = useRef(false);
  useEffect(() => {
    if (route.view !== "accounts" || askedMail.current) return;
    askedMail.current = true;
    void reloadMail();
  }, [route.view, reloadMail]);

  const saved = prices?.saved ?? NONE, runs = prices?.runs ?? NONE;
  const check = usePriceCheck(runs, reloadPrices);
  const book = useMemo(() => mergeBook(SEED, saved, placeName), [saved]);
  const ready = useMemo(() => {
    if (!core) return null;
    const cards = pointsCards(core.data, core.now);
    const scored = scoreCards(core.data.cards.map((c) => c.product_key));
    return {
      cards, scored, wallet: planWallet(core.data, cards, core.expiries, core.now), map: mapCards(cards, core.now),
      accounts: partnerAccounts(core.data.loyalty), rateChange: ratesChangeAhead(core.now) && cards.some((c) => c.product_key.startsWith("axis_")),
      offers: planOffers(sortOffers(deals?.deals ?? NONE, scored, core.now.getTime()).live),
    };
  }, [core, deals?.deals]);

  const afterSave = async (said: string) => {
    await reloadCore();
    setToast(said);
    onExpiringChange();
    if (askedMail.current) void reloadMail();
  };
  const go = (next: Partial<PointsRoute>) => { setSheet(null); onRoute({ ...route, ...next }); };
  const open = (view: PointsView) => {
    setEditing(null);
    // Plan reopens on the trip he left; tapping Plan while in it starts over.
    go(view === "plan" && route.view === "plan" ? { view, trip: null, only: null } : { view });
  };
  const toTrip = (trip: Trip) => { go({ view: "plan", trip }); window.scrollTo({ top: 0, behavior: "instant" }); };
  // A tab waits for its own data: older prices or "no offers" must never flash first.
  const shown = route.view === "plan" ? prices : route.view === "deals" ? deals : true;
  const edit = (target: string) => { go({ view: "accounts" }); setEditing(target); };

  return (
    <div className="pts pts-page">
      <header className="head">
        <h1>Points</h1>
        <nav className="tabs" aria-label="Points sections">{TABS.map(([view, label]) => (
          <button key={view} type="button" className={route.view === view ? "on" : ""} aria-current={route.view === view ? "page" : undefined} onClick={() => open(view)}>{label}</button>
        ))}</nav>
      </header>

      {coreFailed && <Warn hide={core ? "points-stale" : undefined} action="Try again" onAction={reloadCore}>{core ? "Your balances couldn’t be refreshed, so these may be out of date." : "Your balances couldn’t load."}</Warn>}
      {core?.expiriesFailed && route.view === "accounts" && <Warn hide="points-expiries" action="Try again" onAction={reloadCore}>Expiry details from your emails couldn’t load.</Warn>}
      {prices?.failed && route.view === "plan" && <Warn hide="points-prices" action="Try again" onAction={reloadPrices}>The latest prices couldn’t load, so these are older ones.</Warn>}
      {deals?.error && route.view === "deals" && <Warn hide={deals.deals.length ? "deals-stale" : undefined} action="Try again" onAction={reloadDeals}>Deals couldn’t load.</Warn>}

      {!core || !ready || !shown ? !coreFailed && <p className="soft loading" role="status"><i className="spin" aria-hidden="true" />Loading your points…</p> : <>
        {route.view === "plan" && <Plan book={book} wallet={ready.wallet} now={core.now} trip={route.trip} onTrip={toTrip} home={home} setHome={setHome}
          only={route.only} onOnly={(only) => go({ only })} check={check} health={pricesHealth(runs, core.now.getTime())} offers={ready.offers} />}
        {route.view === "map" && <TransferMap cards={ready.map} rateChange={ready.rateChange} partner={marked} onPartner={setMarked} onOpen={setSheet} onAddCard={() => onNavigate("Cards")} />}
        {route.view === "accounts" && <MyPoints data={core.data} cards={ready.cards} expiries={core.expiries} next={ready.wallet.next} statements={statements} email={email} now={core.now}
          editing={editing} onEditing={setEditing} onSaved={afterSave} onAdd={() => setAdding({ first: null })} onPartner={setSheet} onNavigate={onNavigate} />}
        {route.view === "deals" && deals && <Deals deals={deals} cards={ready.map} scoreCards={ready.scored} held={ready.wallet.held} now={core.now} rateChange={ready.rateChange}
          onSave={async (row) => { const failed = await saveDeal(row); if (!failed) { await reloadDeals(); setToast("Deal added."); } return failed; }}
          onDelete={async (d) => { const failed = await removeDeal(d.id); if (!failed) { await reloadDeals(); setToast("Deal deleted."); } return failed; }}
          onMap={() => go({ view: "map" })} />}

        {sheet && <PartnerSheet key={sheet} program={sheet} cards={ready.map} rateChange={ready.rateChange} accounts={ready.accounts.get(sheet) ?? []} next={ready.wallet.next[sheet]} family={ready.wallet.family}
          book={book} home={home} onClose={() => setSheet(null)} onEdit={(id) => edit(`account:${id}`)} onAdd={(first) => { setSheet(null); setAdding({ first }); }}
          onPlan={(only) => { go({ view: "plan", trip: null, only }); window.scrollTo({ top: 0, behavior: "instant" }); }} onTrip={toTrip} />}
        {adding && <AccountSheet loyalty={core.data.loyalty} family={familyNames(ready.cards, core.data.loyalty)} first={adding.first} onClose={() => setAdding(null)} onSaved={afterSave} onCards={() => onNavigate("Cards")} />}
      </>}
      {toast && <Toast text={toast} onDone={() => setToast(null)} />}
    </div>
  );
}
