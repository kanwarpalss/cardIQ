"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import { loadRedemptions, type RedemptionsData } from "@/lib/redemptions-data";
import type { PartnerExpiry } from "@/lib/transfer-partners/partner-holdings";
import PartnerGuide from "./redemptions/PartnerGuide";

const TransferPartners = dynamic(() => import("./redemptions/TransferPartners"));
const Accounts = dynamic(() => import("./RedemptionsTab").then(module => module.MilesSection));

const VIEWS = [["guide", "Redemption guide"], ["transfers", "Transfers"], ["accounts", "My accounts"]] as const;
export type PartnerView = (typeof VIEWS)[number][0];

export default function PartnersTab({ view, onView, onNavigate, onExpiringChange }: {
  view: PartnerView;
  onView: (view: PartnerView) => void;
  onNavigate: (tab: string) => void;
  onExpiringChange: () => void;
}) {
  const [data, setData] = useState<RedemptionsData | null>(null);
  const [pending, setPending] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [expiries, setExpiries] = useState<PartnerExpiry[]>([]);
  const [expiryError, setExpiryError] = useState(false);
  const [expiryRetry, setExpiryRetry] = useState(0);

  const reload = useCallback(async () => {
    setPending(true);
    setLoadError(false);
    try {
      const result = await loadRedemptions();
      setData(result);
      setLoadError(Boolean(result.error || result.perksTableMissing));
    } catch {
      setLoadError(true);
    } finally {
      setPending(false);
    }
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  useEffect(() => {
    if (view !== "guide") return;
    const request = new AbortController();
    fetch("/api/rewards/partner-expiries", { signal: request.signal, cache: "no-store" })
      .then(async response => {
        if (!response.ok) throw new Error("Statements unavailable");
        const result = await response.json() as { expiries: PartnerExpiry[] };
        if (request.signal.aborted) return;
        setExpiries(result.expiries);
        setExpiryError(false);
      })
      .catch(() => {
        if (!request.signal.aborted) {
          setExpiries([]);
          setExpiryError(true);
        }
      });
    return () => request.abort();
  }, [view, expiryRetry]);

  const afterAccountChange = () => {
    void reload();
    onExpiringChange();
  };

  return (
    <div className="mx-auto max-w-5xl space-y-4 px-4 pb-10 pt-6 sm:px-6 sm:pt-8">
      <header>
        <h1 className="font-serif text-3xl font-semibold text-mist">Partners</h1>
        <p className="mt-1 text-sm text-mist/80">Your airline and hotel balances, expiry dates and best redemptions.</p>
      </header>
      <div className="view-switch" role="group" aria-label="Partners sections">
        {VIEWS.map(([key, label]) => (
          <button key={key} type="button" className="min-h-10" aria-pressed={view === key}
            onClick={() => { setAccountError(null); onView(key); }}>{label}</button>
        ))}
      </div>
      {pending && <p role="status" className="text-sm text-mist/80">Loading saved balances…</p>}
      {loadError && <div role="alert" className="flex flex-wrap items-center gap-x-3 rounded-xl border border-amber/40 bg-amber/5 px-3 text-sm text-mist">
        Some saved balances couldn’t load.
        <button type="button" className="min-h-11 font-semibold text-teal underline" onClick={reload}>Retry balances</button>
      </div>}
      {view === "guide" && expiryError && <div role="alert" className="flex flex-wrap items-center gap-x-3 rounded-xl border border-amber/40 bg-amber/5 px-3 text-sm text-mist">
        Expiry statements couldn’t load.
        <button type="button" className="min-h-11 font-semibold text-teal underline" onClick={() => setExpiryRetry(old => old + 1)}>Retry statements</button>
      </div>}
      {view === "guide" && <PartnerGuide data={data} expiries={expiries}
        onAccounts={() => onView("accounts")} onTransfers={() => onView("transfers")} />}
      {view === "transfers" && data && <TransferPartners data={data} onAddCard={() => onNavigate("Cards")} />}
      {view === "accounts" && accountError && <div role="alert" className="flex flex-wrap items-center gap-x-3 rounded-xl border border-ruby/40 bg-ruby/5 px-3 text-sm text-mist">
        {accountError}
        <button type="button" className="min-h-11 font-semibold text-teal underline" onClick={() => setAccountError(null)}>Dismiss</button>
      </div>}
      {view === "accounts" && data && <Accounts data={data} reload={afterAccountChange} setError={setAccountError} />}
    </div>
  );
}
