"use client";

import { useState, useEffect, useCallback } from "react";
import dynamic from "next/dynamic";
import { createClient } from "@/lib/supabase/client";
import { invalidateTransactionsAll } from "@/lib/transactions-cache";
import { invalidateHomeSpend } from "@/lib/home-spend-cache";
import { invalidateOrdersAll } from "@/lib/orders-cache";
import { invalidateVoucherLimits } from "@/lib/voucher-limits-cache";
import { invalidateVouchersAll } from "@/lib/vouchers-cache";
import { loadRedemptions } from "@/lib/redemptions-data";
import { countExpiringSoon } from "@/lib/redemptions";
import type { SyncStatusResponse } from "@/lib/gmail/auto-sync";
import { readRoute, START, viewForLink, writeRoute, type PointsRoute } from "@/lib/points/trip";
import type { CardsSection } from "@/components/CardsTab";
import type { SpendView } from "@/components/SpendTab";
import type { VoucherView } from "@/components/VouchersTab";
import type { ReviewFocus } from "@/components/ReviewTab";
import OverviewTab from "@/components/OverviewTab";
import AutoSync from "@/components/AutoSync";
import RewardsWatch from "@/components/RewardsWatch";
import AppNavigation, { TABS, type Tab } from "@/components/AppNavigation";

// Only one tab is ever mounted at a time (see the `tab === "X" &&` gates
// below), so eagerly importing all eleven pulled every tab's full component
// tree into the initial page load's JS bundle regardless of which one was
// actually visible — confirmed via `.next/static/chunks/app/page-*.js`
// (208KB) before this change. Overview is the default tab and stays eager;
// everything else loads on demand the first time it's opened (2026-09-03).
const TAB_LOADING = () => (
  <div className="flex items-center justify-center py-24 text-sm text-mist/50">Loading…</div>
);
const SpendTab       = dynamic(() => import("@/components/SpendTab"), { loading: TAB_LOADING });
const OrdersTab      = dynamic(() => import("@/components/OrdersTab"), { loading: TAB_LOADING });
const VouchersTab    = dynamic(() => import("@/components/VouchersTab"), { loading: TAB_LOADING });
const ReviewTab      = dynamic(() => import("@/components/ReviewTab"), { loading: TAB_LOADING });
const PointsTab      = dynamic(() => import("@/components/points/PointsTab"), { loading: TAB_LOADING });
const DiningTab      = dynamic(() => import("@/components/DiningTab"), { loading: TAB_LOADING });
const ChatTab        = dynamic(() => import("@/components/ChatTab"), { loading: TAB_LOADING });
const CardsTab       = dynamic(() => import("@/components/CardsTab"), { loading: TAB_LOADING });

/** Sections of Cards that keep their place in the address. */
const cardsUrl = (section?: string) => section === "year-spend" ? "card-year" : section === "statements" ? "statements" : null;
const voucherUrl = (section?: string) => section === "limits" ? "voucher-limits" : section === "finder" ? "voucher-finder" : "vouchers";

export default function Home() {
  const [tab, setTab] = useState<Tab>("Overview");
  const [homeSettled, setHomeSettled] = useState(false);
  const onHomeSettled = useCallback(() => setHomeSettled(true), []);
  const canRefresh = homeSettled || tab !== "Overview";
  const [gmailStatus, setGmailStatus] = useState<SyncStatusResponse | null>(null);
  const [pointsRoute, setPointsRoute] = useState<PointsRoute>(START);
  const [cardsSection, setCardsSection] = useState<CardsSection>("wallet");
  const [spendView, setSpendView] = useState<SpendView>("transactions");
  const [voucherView, setVoucherView] = useState<VoucherView>("wallet");
  const [voucherOpenCurrent, setVoucherOpenCurrent] = useState(false);
  // New object identity per click so re-clicking the same card re-applies the filter.
  const [spendFocus, setSpendFocus] = useState<{ last4: string } | null>(null);
  // Count of order matches awaiting review — drives the "Review" nav badge.
  const [reviewCount, setReviewCount] = useState(0);
  const [reviewFocus, setReviewFocus] = useState<ReviewFocus>();
  // Holdings expiring within 30 days — drives the "Points" nav badge.
  // Loaded here (not inside the tab) so the warning is visible WITHOUT opening
  // the section, which is the entire point of the feature.
  const [expiringCount, setExpiringCount] = useState(0);
  const supabase = createClient();

  useEffect(() => {
    function restoreView() {
      const params = new URL(window.location.href).searchParams;
      const view = params.get("view");
      const points = readRoute(params);
      setSpendFocus(null);
      setVoucherOpenCurrent(false);
      if (view === "card-year") { setTab("Cards"); setCardsSection("year-spend"); }
      else if (view === "statements") { setTab("Cards"); setCardsSection("statements"); }
      else if (view === "spend") { setTab("Spend"); setSpendView("transactions"); }
      else if (view === "spend-by-card") { setTab("Spend"); setSpendView("cards"); }
      else if (view === "vouchers" || view === "voucher-limits" || view === "voucher-finder") {
        setTab("Vouchers"); setVoucherView(view === "voucher-limits" ? "limits" : view === "voucher-finder" ? "finder" : "wallet");
      }
      else if (points) { setTab("Redemptions"); setPointsRoute(points); }
      else {
        setTab(current => current === "Spend" || current === "Vouchers" || current === "Redemptions" ? "Overview" : current);
        setCardsSection(current => current === "year-spend" || current === "statements" ? "wallet" : current);
      }
    }
    restoreView();
    window.addEventListener("popstate", restoreView);
    return () => window.removeEventListener("popstate", restoreView);
  }, []);

  function setViewUrl(view: "card-year" | "statements" | "spend" | "spend-by-card" | ReturnType<typeof voucherUrl> | PointsRoute | null, bonusRoom = false) {
    const url = new URL(window.location.href);
    if (typeof view === "string") url.searchParams.set("view", view);
    else url.searchParams.delete("view");
    if (bonusRoom) url.searchParams.set("bonus", "room");
    else url.searchParams.delete("bonus");
    writeRoute(url.searchParams, typeof view === "string" ? null : view);
    if (url.href !== window.location.href) window.history.pushState(null, "", url);
  }

  function openPoints(route: PointsRoute) {
    setPointsRoute(route);
    setViewUrl(route);
  }

  const refreshReviewCount = useCallback(async () => {
    try {
      const res = await fetch("/api/orders/review?status=pending");
      if (!res.ok) return; // migration not run / offline — just leave the badge off
      const json = await res.json();
      setReviewCount((json.orders ?? []).length);
    } catch { /* silent — badge is a nicety, never blocks the app */ }
  }, []);
  useEffect(() => { if (canRefresh) void refreshReviewCount(); }, [canRefresh, refreshReviewCount]);

  const refreshExpiringCount = useCallback(async () => {
    try {
      const { expiring } = await loadRedemptions();
      setExpiringCount(countExpiringSoon(expiring));
    } catch { /* silent — badge is a nicety, never blocks the app */ }
  }, []);
  useEffect(() => { if (canRefresh) void refreshExpiringCount(); }, [canRefresh, refreshExpiringCount]);

  async function signOut() {
    await supabase.auth.signOut();
    location.reload();
  }

  function navigate(t: string, sub?: string) {
    if (t === "Redemptions" || t === "Partners") {
      openPoints({ ...START, view: viewForLink(t, sub) });
      setTab("Redemptions");
      setSpendFocus(null);
      window.scrollTo({ top: 0, behavior: "instant" });
      return;
    }
    if (!(TABS as readonly string[]).includes(t)) return;
    if (t === "Cards") setCardsSection(sub === "year-spend" || sub === "statements" || sub === "settings" ? sub : "wallet");
    if (t === "Spend") setSpendView(sub === "cards" ? "cards" : "transactions");
    if (t === "Vouchers") {
      setVoucherView(sub === "limits" || sub === "finder" ? sub : "wallet");
      setVoucherOpenCurrent(sub === "limits");
    }
    if (t === "Review") setReviewFocus(undefined);
    setSpendFocus(null);
    setViewUrl(t === "Spend" ? (sub === "cards" ? "spend-by-card" : "spend")
      : t === "Vouchers" ? voucherUrl(sub)
      : t === "Cards" ? cardsUrl(sub) : null);
    setTab(t as Tab);
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function openSpendForCard(last4: string) {
    navigate("Spend");
    setSpendFocus({ last4 });
  }

  // Background Gmail sync — runs on open, on refocus, and periodically while
  // the tab is open, so the app stays current without anyone pressing Sync.
  // Refresh visible data and mark unopened views stale for their next visit.
  const afterAutoSync = useCallback(() => {
    refreshReviewCount();
    refreshExpiringCount();
    invalidateHomeSpend();
    void invalidateTransactionsAll();
    void invalidateOrdersAll();
    void invalidateVouchersAll();
    void invalidateVoucherLimits();
  }, [refreshReviewCount, refreshExpiringCount]);

  return (
    <div className="min-h-screen bg-ink">
      <AutoSync enabled={canRefresh} onSynced={afterAutoSync} onStatus={setGmailStatus} />

      <AppNavigation tab={tab} onNavigate={navigate} onSignOut={signOut}
        reviewCount={reviewCount} expiringCount={expiringCount} />
      <main id="main-content" tabIndex={-1} className="workspace lg:ml-64 min-h-screen" data-section={tab}>
        {/* Points opens on a trip, so there the alerts wait under My points. */}
        <div className="rewards-watch-slot">
          {canRefresh && <RewardsWatch expanded={tab === "Redemptions"} quiet={tab === "Redemptions" && pointsRoute.view !== "accounts"}
            onOpen={() => navigate("Redemptions", "accounts")} onVouchers={() => navigate("Vouchers")} />}
        </div>
        {tab === "Overview" && <OverviewTab onOpenSpend={openSpendForCard} onNavigate={navigate} onSettled={onHomeSettled} lastCheckedAt={gmailStatus?.lastSyncedAt} />}
        {tab === "Spend"    && <SpendTab focusCard={spendFocus} view={spendView} gmailStatus={gmailStatus} onVoucherLimits={() => navigate("Vouchers", "limits")} onViewChange={view => {
          setSpendView(view); setViewUrl(view === "cards" ? "spend-by-card" : "spend");
        }} />}
        {tab === "Orders"   && <OrdersTab onReview={focus => { navigate("Review"); setReviewFocus(focus); }} />}
        {tab === "Vouchers" && <VouchersTab view={voucherView} openCurrent={voucherOpenCurrent} onViewChange={(view, current = false, panel = "month") => {
          if (view === voucherView) return;
          setVoucherOpenCurrent(current);
          setVoucherView(view);
          setViewUrl(voucherUrl(view), panel === "room");
        }} onChanged={refreshExpiringCount} />}
        {tab === "Review"   && <ReviewTab key={reviewFocus?.id} focus={reviewFocus} onChanged={refreshReviewCount} />}
        {tab === "Redemptions" && <PointsTab route={pointsRoute} onRoute={openPoints}
          onNavigate={navigate} onExpiringChange={refreshExpiringCount} />}
        {tab === "Dining"   && <DiningTab />}
        {tab === "Chat"     && <ChatTab />}
        {tab === "Cards"    && <CardsTab section={cardsSection} onSectionChange={section => {
          setCardsSection(section); setViewUrl(cardsUrl(section));
        }} />}
      </main>
    </div>
  );
}
