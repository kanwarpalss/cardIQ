"use client";

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
const SpendTrends = dynamic(() => import("./InsightsTab"), { loading: () => <p className="text-sm text-mist/60 py-8">Loading trends…</p> });
import { useTransactionsAll, refreshTransactionsAll, patchTransactionsAll } from "@/lib/transactions-cache";
import { invalidateHomeSpend } from "@/lib/home-spend-cache";
import { refreshVoucherLimits } from "@/lib/voucher-limits-cache";
import { CARD_REGISTRY } from "@/lib/cards/registry";
import {
  aliasKey,
  effectiveTaxonomy,
  sanitizeTaxonomy,
  subcategoryMap,
  type CategoryPair,
  type CreateSuggestion,
  type TaxonomyOp,
} from "@/lib/category-taxonomy";
import { sendTaxonomyOp, useCategoryTaxonomy } from "@/lib/category-taxonomy-cache";
import { ymd } from "@/lib/format";
import { istDay } from "@/lib/rewards/dates";
import { STATEMENT_TIME_ZONE } from "@/lib/statement-periods";
import {
  readStatementChoice, refreshStatementSpend, saveClosingDay, saveStatementChoice, useStatementSpend,
} from "@/lib/statement-spend-cache";
import CategoryManager from "./category/CategoryManager";
import {
  buildSpendSearchContext,
  filterSpendTransactions,
  summarizeSpendTransactions,
} from "@/lib/spend-filter";
import CardYearSpend     from "./CardYearSpend";
import SpendBreakdowns   from "./SpendBreakdowns";
import SpendFilterPanel  from "./SpendFilterPanel";
import SyncPanel         from "./SyncPanel";
import type { SyncStatusResponse } from "@/lib/gmail/auto-sync";
import TransactionsTable, { type OrderRow, type CategoryPatch } from "./TransactionsTable";
import { confirmedPurchasesByTxn } from "@/lib/spend-details";
import ForeignCurrencyPanel from "./ForeignCurrencyPanel";

// ── Types ───────────────────────────────────────────────────────
type Txn = {
  id: string; card_last4: string; amount_inr: number;
  original_currency: string | null;
  original_amount:   number | null;
  merchant: string | null; category: string | null;
  subcategory?: string | null;
  category_manual?: boolean | null;
  txn_at: string; txn_type: "debit" | "credit"; notes?: string | null;
};
type CardRow = { id: string; last4: string; nickname: string | null; product_key: string };
type OrderApiRow = OrderRow & { txn_id: string | null };
type VoucherApiRow = { id: string; brand: string; brand_key: string; face_value: number | string; txn_id: string | null };
type AllData = { transactions: Txn[]; orders?: OrderApiRow[]; proposals?: OrderApiRow[]; vouchers?: VoucherApiRow[]; cards: CardRow[]; last_sync: string | null };
const spendCardsKey = "cardiq:spend-cards:v1";

// ── Utils ────────────────────────────────────────────────────────────────────
const fmt  = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
const cardLabel = (c: CardRow) => c.nickname || CARD_REGISTRY[c.product_key]?.display_name || c.product_key;
const cardSearchLabel = (c: CardRow) =>
  [c.nickname, CARD_REGISTRY[c.product_key]?.display_name, c.product_key]
    .filter(Boolean)
    .join(" ");

function amountBoundary(value: string): number | null {
  if (!value.trim()) return null;
  return Number(value);
}

function defaultRange() {
  const d = new Date();
  return {
    from: ymd(new Date(d.getFullYear(), d.getMonth(), 1)),
    to:   ymd(d),
  };
}

// ── Component ────────────────────────────────────────────────────────────────
// `focusCard` is a deep-link from Overview card tiles: a fresh object per click
// (identity change re-fires the effect even for the same card).
export type SpendView = "transactions" | "cards" | "trends";

export default function SpendTab({ focusCard, view, onViewChange, onVoucherLimits, gmailStatus }: {
  focusCard?: { last4: string } | null; view: SpendView; onViewChange: (view: SpendView) => void; onVoucherLimits: () => void;
  gmailStatus?: SyncStatusResponse | null;
}) {
  const [trendsOpened, setTrendsOpened] = useState(view === "trends");
  const [initialRange] = useState(defaultRange);
  const init = initialRange;
  const [fromDate, setFromDate] = useState(init.from);
  const [toDate,   setToDate]   = useState(init.to);
  const [selectedCards, setSelectedCards] = useState<Set<string>>(new Set(["all"]));
  const [txnType, setTxnType]   = useState<"all" | "debit" | "credit">("all");
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  const [subcategoryFilter, setSubcategoryFilter] = useState<string | null>(null);
  const [merchantFilter, setMerchantFilter] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [amountMin, setAmountMin] = useState("");
  const [amountMax, setAmountMax] = useState("");
  const [statementChoice, setStatementChoice] = useState<{ cardId: string; period: string } | null>(null);

  const { data: rawAllData, loading } = useTransactionsAll();
  const allData = rawAllData as AllData | null;
  const statementCard = selectedCards.size === 1 && !selectedCards.has("all")
    ? allData?.cards.find(card => selectedCards.has(card.last4))
    : undefined;
  const statementCardId = statementCard?.id;
  const [recat,    setRecat]    = useState<string | null>(null);
  const { data: categoryData } = useCategoryTaxonomy();
  const [managerOpen, setManagerOpen] = useState(false);

  useEffect(() => {
    if (focusCard) {
      chooseCards(new Set([focusCard.last4]));
      return;
    }
    try {
      const saved: unknown = JSON.parse(sessionStorage.getItem(spendCardsKey) ?? "null");
      if (Array.isArray(saved) && saved.length && saved.every(value => typeof value === "string" && /^\d{4}$/.test(value))) {
        setSelectedCards(new Set(saved));
      }
    } catch (error) {
      console.warn("Couldn't restore the Spend card selection.", error);
    }
  }, [focusCard]);

  useEffect(() => {
    if (statementCardId) setStatementChoice({ cardId: statementCardId, period: readStatementChoice(statementCardId).period });
  }, [statementCardId]);

  // The all-cards calendar view never reads statement dates from Gmail.
  const statementSpend = useStatementSpend(view === "transactions" && !!statementCardId);
  const statementAccount = statementSpend.data?.accounts.find(account =>
    statementCard !== undefined && account.last4s.includes(statementCard.last4));
  const statementPeriods = statementAccount?.periods ?? [];
  const activeStatement = statementChoice?.cardId === statementCardId
    ? statementPeriods.find(period => period.value === statementChoice?.period) : undefined;

  // ── Handlers ───────────────────────────────────────────────────────────────
  function chooseCards(cards: Set<string>) {
    setSelectedCards(cards);
    try {
      if (cards.has("all")) sessionStorage.removeItem(spendCardsKey);
      else sessionStorage.setItem(spendCardsKey, JSON.stringify([...cards]));
    } catch (error) {
      console.warn("Couldn't remember the Spend card selection.", error);
    }
  }

  function toggleCard(last4: string) {
    const next = new Set(selectedCards);
    next.delete("all");
    if (next.has(last4)) next.delete(last4);
    else next.add(last4);
    chooseCards(last4 === "all" || next.size === 0 ? new Set(["all"]) : next);
  }

  function chooseStatement(cardId: string, period: string) {
    // Keep the view usable even when the browser blocks storage.
    setStatementChoice({ cardId, period });
    saveStatementChoice(cardId, { ...readStatementChoice(cardId), period });
  }

  async function saveStatementDay(cardId: string, day: number) {
    const problem = await saveClosingDay(cardId, day);
    if (!problem) setStatementChoice({ cardId, period: "current" });
    return problem;
  }

  function selectCalendarDates(from: string, to: string) {
    if (activeStatement && statementCardId) chooseStatement(statementCardId, "");
    setFromDate(from);
    setToDate(to);
  }

  function seeTransactions(
    { card, last4s }: { card: { id: string; last4: string }; last4s: string[] },
    dates: { from: string; to: string } | { statement: string },
  ) {
    resetFilters();
    if ("statement" in dates) {
      chooseCards(new Set([card.last4]));
      chooseStatement(card.id, dates.statement);
    } else {
      chooseStatement(card.id, "");
      chooseCards(new Set(last4s));
      setFromDate(dates.from);
      setToDate(dates.to);
    }
    onViewChange("transactions");
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function resetFilters() {
    const range = defaultRange();
    selectCalendarDates(range.from, range.to);
    chooseCards(new Set(["all"]));
    setTxnType("all");
    setCategoryFilter(null);
    setSubcategoryFilter(null);
    setMerchantFilter(null);
    setSearch("");
    setAmountMin("");
    setAmountMax("");
  }

  async function recategorize() {
    setRecat("Re-categorizing…");
    const res  = await fetch("/api/recategorize", { method: "POST" });
    const json = await res.json();
    setRecat(res.ok
      ? `✓ Re-categorized ${json.updated}/${json.total} transactions${json.kept_manual ? ` · kept ${json.kept_manual} you set by hand` : ""}`
      : `Error: ${json.error}`);
    if (res.ok) refreshTransactionsAll();
  }

  async function handleMerchantSave(old_name: string, new_name: string, category: string, subcategory: string | null) {
    const res = await fetch("/api/merchant-mappings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ old_name, new_name, category, subcategory }),
    });
    if (!res.ok) return;
    if (merchantFilter === old_name) setMerchantFilter(new_name);
    patchTransactionsAll((prev) => ({
      ...prev,
      transactions: (prev.transactions as Txn[]).map((t) =>
        t.merchant === old_name ? { ...t, merchant: new_name, category, subcategory } : t
      ),
    }));
  }

  async function handleTxnCategoryChange(txnId: string, patch: CategoryPatch) {
    const res = await fetch(`/api/transactions/${txnId}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      throw new Error(json.error || `Couldn't save the category (error ${res.status}).`);
    }
    patchTransactionsAll((prev) => ({
      ...prev,
      transactions: (prev.transactions as Txn[]).map((t) =>
        t.id === txnId
          ? {
              ...t,
              ...(patch.category !== undefined ? { category: patch.category } : {}),
              ...(patch.subcategory !== undefined ? { subcategory: patch.subcategory } : {}),
              category_manual: true,
            }
          : t
      ),
    }));
  }

  async function handleBulkCategory(ids: string[], pair: CategoryPair, rememberMerchant: string | null) {
    const res = await fetch("/api/transactions/bulk-category", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids, category: pair.category, subcategory: pair.subcategory, remember_merchant: rememberMerchant }),
    });
    const json = await res.json().catch(() => ({}));
    // A partial failure still changed some rows — reload so the screen is true.
    if (!res.ok) { void refreshTransactionsAll(); throw new Error(json.error || `Couldn't save (error ${res.status}).`); }
    const picked = new Set(ids);
    patchTransactionsAll((prev) => ({
      ...prev,
      transactions: (prev.transactions as Txn[]).map((t) =>
        picked.has(t.id) ? { ...t, category: pair.category, subcategory: pair.subcategory, category_manual: true } : t
      ),
    }));
    return { updated: Number(json.updated ?? ids.length), remembered: json.remembered === true };
  }

  // Picker "+ New …" rows. Before migration 025 the name is simply saved on
  // the transaction (as custom values always were) and shows up from there.
  async function handleCreateCategory(s: CreateSuggestion): Promise<CategoryPair | null> {
    const pair: CategoryPair = s.kind === "category"
      ? { category: s.category, subcategory: null }
      : { category: s.category, subcategory: s.subcategory };
    if (categoryData?.table_missing) return pair;
    if (s.kind === "category" || s.newCategory) await sendTaxonomyOp({ op: "add_category", name: s.category });
    if (s.kind === "subcategory") await sendTaxonomyOp({ op: "add_subcategory", category: s.category, name: s.subcategory });
    return pair;
  }

  async function runCategoryOp(op: TaxonomyOp): Promise<string> {
    const res = await sendTaxonomyOp(op);
    const { transactions: t, rules } = res.moved ?? { transactions: 0, rules: 0 };
    if (t || rules) {
      await refreshTransactionsAll();
      if (categoryFilter) { setCategoryFilter(null); setSubcategoryFilter(null); }
    }
    const moved = [t ? `${t} transaction${t === 1 ? "" : "s"}` : "", rules ? `${rules} merchant rule${rules === 1 ? "" : "s"}` : ""]
      .filter(Boolean).join(" and ");
    return moved ? `${res.summary} Updated ${moved}.` : res.summary;
  }

  async function handleTxnNotesChange(txnId: string, notes: string) {
    const res = await fetch(`/api/transactions/${txnId}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ notes }),
    });
    if (!res.ok) return;
    patchTransactionsAll((prev) => ({
      ...prev,
      transactions: (prev.transactions as Txn[]).map((t) => t.id === txnId ? { ...t, notes } : t),
    }));
  }

  async function handleNotesBulk(merchant: string, notes: string) {
    const res = await fetch("/api/transactions/bulk-notes", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ merchant, notes }),
    });
    if (!res.ok) return;
    patchTransactionsAll((prev) => ({
      ...prev,
      transactions: (prev.transactions as Txn[]).map((t) => t.merchant === merchant ? { ...t, notes } : t),
    }));
  }

  // ── Memos ──────────────────────────────────────────────────────────────────
  // One tree for every category control on this screen: the user's saved
  // list (or the defaults) plus any value already on a transaction.
  const taxonomy = useMemo(
    () => effectiveTaxonomy(sanitizeTaxonomy(categoryData?.taxonomy), allData?.transactions ?? []),
    [categoryData, allData],
  );
  const allCategories = useMemo(() => taxonomy.map((n) => n.name), [taxonomy]);

  // Transactions per category and per category+subcategory, for the manager.
  const categoryCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of allData?.transactions ?? []) {
      const cat = t.category?.trim() || "Uncategorized";
      map.set(aliasKey(cat), (map.get(aliasKey(cat)) ?? 0) + 1);
      const sub = t.subcategory?.trim();
      if (sub) map.set(aliasKey(cat, sub), (map.get(aliasKey(cat, sub)) ?? 0) + 1);
    }
    return map;
  }, [allData]);

  const allMerchants = useMemo(() => {
    const set = new Set<string>();
    for (const t of allData?.transactions ?? []) set.add(t.merchant?.trim() || "(missing)");
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [allData]);

  const existingNotes = useMemo(() => {
    const set = new Set<string>();
    for (const t of allData?.transactions ?? []) {
      if (t.notes?.trim()) set.add(t.notes.trim());
    }
    return Array.from(set);
  }, [allData]);

  // Subcategories per category, from the same tree (filter panel shape).
  const subcategorySuggestions = useMemo(() => subcategoryMap(taxonomy), [taxonomy]);

  const filterSubcategories = useMemo(() => {
    const set = new Set<string>();
    if (categoryFilter) {
      for (const value of subcategorySuggestions[categoryFilter] ?? []) set.add(value);
    } else {
      for (const values of Object.values(subcategorySuggestions)) {
        for (const value of values) set.add(value);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [categoryFilter, subcategorySuggestions]);

  // Matched order emails keyed by transaction id (expand-row enrichment).
  const ordersByTxn = useMemo(() => confirmedPurchasesByTxn(allData?.orders ?? []), [allData]);
  // Likely matches waiting for a yes or no. Shown on the charge, counted nowhere.
  const proposalsByTxn = useMemo(() => new Map((allData?.proposals ?? []).flatMap(o => o.txn_id ? [[o.txn_id, o] as const] : [])), [allData]);

  // Vouchers a charge funded, keyed by that funding txn id — lets a GYFTR row
  // show the brand it bought ("Gyftr → Pure Home + Living"). One charge can buy
  // several brands/denominations in one go, so it's a list.
  const vouchersByTxn = useMemo(() => {
    const map = new Map<string, { brand: string; face_value: number }[]>();
    for (const v of allData?.vouchers ?? []) {
      if (!v.txn_id) continue;
      const list = map.get(v.txn_id) ?? [];
      list.push({ brand: v.brand, face_value: Number(v.face_value) });
      map.set(v.txn_id, list);
    }
    return map;
  }, [allData]);

  const searching = search.trim().length > 0;
  const searchContext = useMemo(() => searching ? buildSpendSearchContext(
    allData?.transactions ?? [],
    (allData?.cards ?? []).map((card) => ({ last4: card.last4, label: cardSearchLabel(card) })),
    ordersByTxn,
    vouchersByTxn,
  ) : undefined, [allData, ordersByTxn, searching, vouchersByTxn]);

  const minAmount = amountBoundary(amountMin);
  const maxAmount = amountBoundary(amountMax);
  const amountError =
    (minAmount !== null && (!Number.isFinite(minAmount) || minAmount < 0)) ||
    (maxAmount !== null && (!Number.isFinite(maxAmount) || maxAmount < 0))
      ? "Amounts must be zero or more."
      : minAmount !== null && maxAmount !== null && minAmount > maxAmount
        ? "Minimum cannot exceed maximum."
        : null;

  const filterFrom = activeStatement?.from ?? fromDate;
  const filterTo = activeStatement?.to ?? toDate;
  const statementDates = !!activeStatement;
  // A statement belongs to the account, so it includes the numbers a replaced card had before.
  const accountCards = activeStatement ? statementAccount?.last4s.join() : undefined;
  const cardsInView = useMemo(() => (accountCards ? new Set(accountCards.split(",")) : selectedCards), [accountCards, selectedCards]);
  const dateTimeZone = statementDates ? STATEMENT_TIME_ZONE : undefined;
  const filteredTxns = useMemo(() => {
    if (!allData) return [];
    return filterSpendTransactions(allData.transactions, {
      from: filterFrom,
      to: filterTo,
      statementDates,
      selectedCards: cardsInView,
      txnType,
      category: categoryFilter,
      subcategory: subcategoryFilter,
      merchant: merchantFilter,
      search,
      amountMin: minAmount,
      amountMax: maxAmount,
      searchContext,
    });
  }, [
    allData,
    filterFrom,
    filterTo,
    statementDates,
    cardsInView,
    txnType,
    categoryFilter,
    subcategoryFilter,
    merchantFilter,
    search,
    minAmount,
    maxAmount,
    searchContext,
  ]);
  const filterKey = [
    filterFrom,
    filterTo,
    activeStatement?.value ?? "",
    [...selectedCards].sort().join(","),
    txnType,
    categoryFilter ?? "",
    subcategoryFilter ?? "",
    merchantFilter ?? "",
    search,
    amountMin,
    amountMax,
  ].join("|");

  // This same filtered array feeds the totals, table, and compact breakdown.
  const aggregates = useMemo(() => summarizeSpendTransactions(filteredTxns), [filteredTxns]);
  const { foreignTxns } = aggregates;

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="max-w-6xl mx-auto px-6 py-8 space-y-4 pb-6">

      <div><p className="eyebrow mb-2">THE EVERYDAY EDIT</p><h1 className="font-serif text-3xl font-semibold">Your spending.</h1></div>
      <div className="spend-view-row">
        <div className="view-switch" role="group" aria-label="Spend view">
          <button type="button" aria-pressed={view === "transactions"} onClick={() => onViewChange("transactions")}>Transactions</button>
          <button type="button" aria-pressed={view === "cards"} onClick={() => onViewChange("cards")}>By card</button>
          <button type="button" aria-pressed={view === "trends"} onClick={() => { setTrendsOpened(true); onViewChange("trends"); }}>Trends</button>
        </div>
        {view === "cards" ? <button type="button" className="manage-categories-button" onClick={onVoucherLimits}>
          Portal bonuses
        </button> : <button type="button" className="manage-categories-button" aria-haspopup="dialog" onClick={() => setManagerOpen(true)}>
          Manage categories
        </button>}
      </div>
      <CategoryManager
        open={managerOpen}
        onClose={() => setManagerOpen(false)}
        taxonomy={taxonomy}
        counts={categoryCounts}
        tableMissing={categoryData?.table_missing === true}
        runOp={runCategoryOp}
      />
      {view === "cards" && <CardYearSpend onSeeTransactions={seeTransactions} />}
      <div hidden={view !== "trends"}>{trendsOpened && <SpendTrends />}</div>
      <div hidden={view !== "transactions"} className="space-y-4">
      <SpendFilterPanel
        search={search}
        onSearchChange={setSearch}
        from={fromDate}
        to={toDate}
        onPeriodChange={selectCalendarDates}
        statement={statementCardId ? {
          cardId: statementCardId,
          state: statementPeriods.length ? "ready" : statementAccount ? "ask" : statementSpend.error ? "error" : "loading",
          error: statementSpend.error,
          periods: statementPeriods,
          active: activeStatement,
          day: statementAccount?.source === "typed" ? readStatementChoice(statementAccount.card.id).day : null,
          suggestedDay: statementAccount?.suggestedDay ?? null,
          onSelect: value => chooseStatement(statementCardId, value),
          onSaveDay: day => saveStatementDay(statementAccount?.card.id ?? statementCardId, day),
          onRetry: () => void refreshStatementSpend(),
        } : undefined}
        merchant={merchantFilter}
        merchants={allMerchants}
        onMerchantChange={setMerchantFilter}
        category={categoryFilter}
        categories={allCategories}
        onCategoryChange={(value) => {
          setCategoryFilter(value);
          if (value && subcategoryFilter && !(subcategorySuggestions[value] ?? []).includes(subcategoryFilter)) {
            setSubcategoryFilter(null);
          }
        }}
        subcategory={subcategoryFilter}
        subcategories={filterSubcategories}
        onSubcategoryChange={setSubcategoryFilter}
        amountMin={amountMin}
        amountMax={amountMax}
        onAmountMinChange={setAmountMin}
        onAmountMaxChange={setAmountMax}
        amountError={amountError}
        selectedCards={selectedCards}
        cards={(allData?.cards ?? []).map((card) => ({
          id: card.id,
          last4: card.last4,
          label: cardLabel(card),
        }))}
        onToggleCard={toggleCard}
        txnType={txnType}
        onTxnTypeChange={setTxnType}
        resultCount={filteredTxns.length}
        onReset={resetFilters}
      />

      {loading && !allData && (
        <div className="flex items-center justify-center py-16 text-mist/55 text-sm">Loading…</div>
      )}

      {allData && (
        <details className="spend-overview">
          <summary>
            <span><span className="net-label">Net spend</span><strong>{fmt(aggregates.summary.net)}</strong><small>{aggregates.summary.debit_count} spends · {aggregates.summary.credit_count} refunds{foreignTxns.length > 0 ? ` · ${foreignTxns.length} foreign` : ""}</small></span>
            <span className="net-expand">All totals ⌄</span>
          </summary>
          <div className="p-3">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <StatTile
            label="Total spend"
            value={fmt(aggregates.summary.total_debit)}
            sub={`${aggregates.summary.debit_count} spend${aggregates.summary.debit_count === 1 ? "" : "s"} · in INR`}
            accent="gold"
          />
          <StatTile
            label="Refunded"
            value={fmt(aggregates.summary.total_credit)}
            sub={`${aggregates.summary.credit_count} refund${aggregates.summary.credit_count === 1 ? "" : "s"} · in INR`}
            accent="emerald"
          />
          <StatTile
            label="Net spend"
            value={fmt(aggregates.summary.net)}
            sub="spends − refunds"
            accent="gold"
          />
          <StatTile
            label="Foreign entries"
            value={String(foreignTxns.length)}
            sub="INR at transaction date"
            accent="muted"
          />
        </div>
          </div>
        </details>
      )}

      {allData && filteredTxns.length === 0 && (
        <div className="rounded-2xl border border-rim bg-surface text-center py-12 px-5 text-mist/55 text-sm">
          No transactions match these filters. Try removing one filter or widening the period.
        </div>
      )}

      {allData && filteredTxns.length > 0 && (
        <>
          {filteredTxns.length > 0 && (
            <TransactionsTable
              resultKey={filterKey}
              dateTimeZone={dateTimeZone}
              transactions={filteredTxns}
              allTransactions={allData.transactions}
              cards={allData.cards}
              taxonomy={taxonomy}
              ordersByTxn={ordersByTxn}
              proposalsByTxn={proposalsByTxn}
              vouchersByTxn={vouchersByTxn}
              existingNotes={existingNotes}
              onMerchantSave={handleMerchantSave}
              onCategoryChange={handleTxnCategoryChange}
              onBulkCategory={handleBulkCategory}
              onCreateCategory={handleCreateCategory}
              onManageCategories={() => setManagerOpen(true)}
              onNotesChange={handleTxnNotesChange}
              onNotesBulk={handleNotesBulk}
            />
          )}

          {/* ── Foreign currency panel (renders only if foreign txns exist) ── */}
          {foreignTxns.length > 0 && <details className="disclosure-panel"><summary>Foreign currency <span>{foreignTxns.length} transactions · compare rates</span></summary><div className="mt-3"><ForeignCurrencyPanel transactions={foreignTxns} dateTimeZone={dateTimeZone} /></div></details>}

          {(aggregates.by_category.length > 0 || aggregates.by_merchant.length > 0) && (
            <details className="disclosure-panel"><summary>Filtered breakdown <span>Categories &amp; merchants</span></summary><div className="mt-3">
            <SpendBreakdowns
              categories={aggregates.by_category}
              merchants={aggregates.by_merchant}
              categoryFilter={categoryFilter}
              onCategoryFilter={(value) => {
                setCategoryFilter(value);
                setSubcategoryFilter(null);
              }}
              taxonomy={taxonomy}
              onCreateCategory={handleCreateCategory}
              onMerchantSave={handleMerchantSave}
            />
            </div></details>
          )}
        </>
      )}

      <section className="rounded-2xl border border-rim bg-surface px-5 py-4 shadow-card">
        <details>
          <summary className="cursor-pointer list-none flex items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-medium text-mist/75">Update spend data</h2>
              <p className="text-2xs text-mist/40 mt-0.5">Gmail sync and re-categorization tools</p>
            </div>
            <span className="text-xs text-gold/60">Open tools ▾</span>
          </summary>
          <div className="pt-4 mt-4 border-t border-wire">
            <div className="flex items-start justify-between gap-4 flex-wrap">
              <p className="text-xs text-mist/55">
                Emails are read once and their transaction data is stored locally.
              </p>
              <button
                type="button"
                onClick={recategorize}
                className="text-xs text-mist/60 hover:text-gold transition-colors whitespace-nowrap"
              >
                Re-categorize
              </button>
            </div>
            <div className="mt-4">
              <SyncPanel status={gmailStatus} onSyncComplete={() => { invalidateHomeSpend(); void refreshTransactionsAll(); void refreshVoucherLimits(); }} />
            </div>
            {recat && (
              <div className={`mt-3 text-xs px-3 py-2 rounded-lg border ${
                recat.startsWith("✓")
                  ? "border-emerald/30 bg-emerald/5 text-emerald"
                  : "border-ruby/30 bg-ruby/5 text-ruby"
              }`}>
                {recat}
              </div>
            )}
          </div>
        </details>
      </section>
      </div>
    </div>
  );
}

// ── Sub-components ────────────────────────────────────────────────────────────

function StatTile({ label, value, sub, accent }: {
  label: string; value: string; sub: string; accent: "gold" | "emerald" | "muted";
}) {
  const valClass = accent === "gold" ? "text-gold" : accent === "emerald" ? "text-emerald" : "text-mist/80";
  return (
    <div className="stat-tile">
      <div className="text-2xs uppercase tracking-widest text-mist/55 mb-2">{label}</div>
      <div className={`stat-tile-value tabular-nums ${valClass}`}>{value}</div>
      <div className="text-2xs text-mist/55 mt-1">{sub}</div>
    </div>
  );
}
