"use client";

import { useState, useEffect, useCallback } from "react";
import dynamic from "next/dynamic";
import { createClient } from "@/lib/supabase/client";
import { refreshTransactionsAll } from "@/lib/transactions-cache";
import { refreshVoucherLimits } from "@/lib/voucher-limits-cache";
import { loadRedemptions } from "@/lib/redemptions-data";
import { countExpiringSoon } from "@/lib/redemptions";
import type { Sub as RedemptionSub } from "@/components/RedemptionsTab";
import type { PartnerView } from "@/components/PartnersTab";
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
const RedemptionsTab = dynamic(() => import("@/components/RedemptionsTab"), { loading: TAB_LOADING });
const PartnersTab    = dynamic(() => import("@/components/PartnersTab"), { loading: TAB_LOADING });
const DiningTab      = dynamic(() => import("@/components/DiningTab"), { loading: TAB_LOADING });
const ChatTab        = dynamic(() => import("@/components/ChatTab"), { loading: TAB_LOADING });
const CardsTab       = dynamic(() => import("@/components/CardsTab"), { loading: TAB_LOADING });

export default function Home() {
  const [tab, setTab] = useState<Tab>("Overview");
  const [partnerView, setPartnerView] = useState<PartnerView>("guide");
  const [cardsSection, setCardsSection] = useState<CardsSection>("wallet");
  const [spendView, setSpendView] = useState<SpendView>("transactions");
  const [voucherView, setVoucherView] = useState<VoucherView>("wallet");
  const [voucherOpenCurrent, setVoucherOpenCurrent] = useState(false);
  // New object identity per click so re-clicking the same card re-applies the filter.
  const [spendFocus, setSpendFocus] = useState<{ last4: string } | null>(null);
  // Same pattern for deep-linking into a Redemptions sub-section.
  const [redemptionFocus, setRedemptionFocus] = useState<{ sub: RedemptionSub } | null>(null);
  // Count of order matches awaiting review — drives the "Review" nav badge.
  const [reviewCount, setReviewCount] = useState(0);
  const [reviewFocus, setReviewFocus] = useState<ReviewFocus>();
  // Holdings expiring within 30 days — drives the "Redemptions" nav badge.
  // Loaded here (not inside the tab) so the warning is visible WITHOUT opening
  // the section, which is the entire point of the feature.
  const [expiringCount, setExpiringCount] = useState(0);
  const supabase = createClient();

  useEffect(() => {
    function restoreView() {
      const view = new URL(window.location.href).searchParams.get("view");
      setSpendFocus(null);
      setVoucherOpenCurrent(false);
      if (view === "card-year") { setTab("Cards"); setCardsSection("year-spend"); }
      else if (view === "spend") { setTab("Spend"); setSpendView("transactions"); }
      else if (view === "spend-by-card") { setTab("Spend"); setSpendView("cards"); }
      else if (view === "vouchers" || view === "voucher-limits") {
        setTab("Vouchers"); setVoucherView(view === "voucher-limits" ? "limits" : "wallet");
      }
      else if (view === "rewards") setTab("Redemptions");
      else if (view === "partners" || view === "partner-accounts" || view === "partner-transfers") {
        setTab("Partners");
        setPartnerView(view === "partner-accounts" ? "accounts" : view === "partner-transfers" ? "transfers" : "guide");
      }
      else {
        setTab(current => current === "Spend" || current === "Vouchers" || current === "Redemptions" || current === "Partners" ? "Overview" : current);
        setCardsSection(current => current === "year-spend" ? "wallet" : current);
      }
    }
    restoreView();
    window.addEventListener("popstate", restoreView);
    return () => window.removeEventListener("popstate", restoreView);
  }, []);

<<<<<<< HEAD
  function setViewUrl(view: "card-year" | "spend" | "spend-by-card" | "vouchers" | "voucher-limits" | "rewards" | null) {
=======
  function setViewUrl(view: "card-year" | "spend" | "spend-by-card" | "vouchers" | "rewards" |
    "partners" | "partner-accounts" | "partner-transfers" | null) {
>>>>>>> ace6296 (Add a dedicated airline and hotel Partners tab)
    const url = new URL(window.location.href);
    if (url.searchParams.get("view") === view) return;
    if (view) url.searchParams.set("view", view);
    else url.searchParams.delete("view");
    window.history.pushState(null, "", url);
  }

  const refreshReviewCount = useCallback(async () => {
    try {
      const res = await fetch("/api/orders/review?status=pending");
      if (!res.ok) return; // migration not run / offline — just leave the badge off
      const json = await res.json();
      setReviewCount((json.orders ?? []).length);
    } catch { /* silent — badge is a nicety, never blocks the app */ }
  }, []);
  useEffect(() => { refreshReviewCount(); }, [refreshReviewCount]);

  const refreshExpiringCount = useCallback(async () => {
    try {
      const { expiring } = await loadRedemptions();
      setExpiringCount(countExpiringSoon(expiring));
    } catch { /* silent — badge is a nicety, never blocks the app */ }
  }, []);
  useEffect(() => { refreshExpiringCount(); }, [refreshExpiringCount]);

  async function signOut() {
    await supabase.auth.signOut();
    location.reload();
  }

  // `sub` deep-links into a tab's inner section — currently only Redemptions
  // has them. Without it, Overview's "Add a balance →" landed on Redemptions'
  // default Miles sub-section instead of Card points (fixed 2026-08-17).
  function navigate(t: string, sub?: string) {
    if (t === "Redemptions" && (sub === "miles" || sub === "partners")) {
      navigate("Partners", sub === "miles" ? "accounts" : "transfers");
      return;
    }
    if (!(TABS as readonly string[]).includes(t)) return;
    if (t === "Redemptions" && sub) setRedemptionFocus({ sub: sub as RedemptionSub });
    if (t === "Partners") setPartnerView(sub === "accounts" || sub === "transfers" ? sub : "guide");
    if (t === "Cards") setCardsSection(sub === "year-spend" || sub === "settings" ? sub : "wallet");
    if (t === "Spend") setSpendView(sub === "cards" ? "cards" : "transactions");
    if (t === "Vouchers") {
      setVoucherView(sub === "limits" ? "limits" : "wallet");
      setVoucherOpenCurrent(sub === "limits");
    }
    if (t === "Review") setReviewFocus(undefined);
    setSpendFocus(null);
<<<<<<< HEAD
    setViewUrl(t === "Spend" ? (sub === "cards" ? "spend-by-card" : "spend") : t === "Vouchers" ? (sub === "limits" ? "voucher-limits" : "vouchers") : t === "Redemptions" ? "rewards"
=======
    setViewUrl(t === "Spend" ? (sub === "cards" ? "spend-by-card" : "spend") : t === "Vouchers" ? "vouchers" : t === "Redemptions" ? "rewards"
      : t === "Partners" ? (sub === "accounts" ? "partner-accounts" : sub === "transfers" ? "partner-transfers" : "partners")
>>>>>>> ace6296 (Add a dedicated airline and hotel Partners tab)
      : t === "Cards" && sub === "year-spend" ? "card-year" : null);
    setTab(t as Tab);
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function openSpendForCard(last4: string) {
    navigate("Spend");
    setSpendFocus({ last4 });
  }

  // Background Gmail sync — runs on open, on refocus, and periodically while
  // the tab is open, so the app stays current without anyone pressing Sync.
  // A successful sync refreshes the nav badges so they reflect the new data.
  const afterAutoSync = useCallback(() => {
    refreshReviewCount();
    refreshExpiringCount();
    refreshTransactionsAll();
    refreshVoucherLimits();
  }, [refreshReviewCount, refreshExpiringCount]);

  return (
    <div className="min-h-screen bg-ink">
      <AutoSync onSynced={afterAutoSync} />

      <AppNavigation tab={tab} onNavigate={navigate} onSignOut={signOut}
        reviewCount={reviewCount} expiringCount={expiringCount} />
      <main id="main-content" tabIndex={-1} className="workspace lg:ml-64 min-h-screen" data-section={tab}>
        <RewardsWatch expanded={tab === "Redemptions"} onOpen={() => navigate("Redemptions")} onVouchers={() => navigate("Vouchers")} />
        {tab === "Overview" && <OverviewTab onOpenSpend={openSpendForCard} onNavigate={navigate} />}
        {tab === "Spend"    && <SpendTab focusCard={spendFocus} view={spendView} onVoucherLimits={() => navigate("Vouchers", "limits")} onViewChange={view => {
          setSpendView(view); setViewUrl(view === "cards" ? "spend-by-card" : "spend");
        }} />}
        {tab === "Orders"   && <OrdersTab onReview={focus => { navigate("Review"); setReviewFocus(focus); }} />}
        {tab === "Vouchers" && <VouchersTab view={voucherView} openCurrent={voucherOpenCurrent} onViewChange={view => {
          if (view === voucherView) return;
          setVoucherOpenCurrent(false);
          setVoucherView(view);
          setViewUrl(view === "limits" ? "voucher-limits" : "vouchers");
        }} onChanged={refreshExpiringCount} />}
        {tab === "Review"   && <ReviewTab key={reviewFocus?.id} focus={reviewFocus} onChanged={refreshReviewCount} />}
        {tab === "Redemptions" && (
          <RedemptionsTab onNavigate={navigate} onExpiringChange={refreshExpiringCount}
            focusSub={redemptionFocus} />
        )}
        {tab === "Partners" && <PartnersTab view={partnerView} onView={view => navigate("Partners", view)}
          onNavigate={navigate} onExpiringChange={refreshExpiringCount} />}
        {tab === "Dining"   && <DiningTab />}
        {tab === "Chat"     && <ChatTab />}
        {tab === "Cards"    && <CardsTab section={cardsSection} onSectionChange={section => {
          setCardsSection(section); setViewUrl(section === "year-spend" ? "card-year" : null);
        }} />}
      </main>
    </div>
  );
}
