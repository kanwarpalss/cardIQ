"use client";

import { useEffect, useRef, useState } from "react";
import { gmailRefreshRequested, type SyncStatusResponse } from "@/lib/gmail/auto-sync";
import { queueBrowserRefresh } from "@/lib/gmail/refresh-client";
import { runFullSync } from "@/lib/gmail/stream-sync";

interface Props {
  status?: SyncStatusResponse | null;
  onSyncComplete: () => void;
}

// Backfill presets (days). Re-scans that window so newly-supported senders
// or anything the incremental cursor skipped gets picked up. ~8y = "everything".
const BACKFILL_OPTIONS: Array<{ label: string; days: number }> = [
  { label: "Last 30 days", days: 30 },
  { label: "Last 90 days", days: 90 },
  { label: "Last year", days: 365 },
  { label: "Everything (8 yrs)", days: 365 * 8 },
];

export default function SyncPanel({ status, onSyncComplete }: Props) {
  const lastSyncedAt = status?.lastSyncedAt ?? null;
  const [syncing,   setSyncing]   = useState(false);
  const [progress,  setProgress]  = useState<string | null>(null);
  const [result,    setResult]    = useState<string | null>(null);
  const [resultOk,  setResultOk]  = useState(true);
  const [menuOpen,  setMenuOpen]  = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const backgroundPhase = status?.background?.phase;
  const busy = syncing || backgroundPhase === "queued" || backgroundPhase === "running";

  // Close the dropdown on an outside click or Escape.
  useEffect(() => {
    if (!menuOpen) return;
    function onDown(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setMenuOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  async function runSync(lookbackDays?: number) {
    setMenuOpen(false);
    setSyncing(true);
    setResult(null);
    setProgress(lookbackDays ? `Starting the last ${lookbackDays} days…` : "Requesting Gmail refresh…");

    try {
      if (lookbackDays === undefined && status?.hasCursor !== false && await queueBrowserRefresh()) {
        setResultOk(true);
        setResult("Refresh requested. You can keep using cardIQ.");
        return;
      }
      // An explicit history import keeps the detailed progress stream.
      const report = await runFullSync(lookbackDays, setProgress);
      const failure = report.bankError ?? report.ordersError;
      const changes = [
        report.newTxns && `${report.newTxns} new transaction${report.newTxns === 1 ? "" : "s"}`,
        report.newOrders && `${report.newOrders} new order${report.newOrders === 1 ? "" : "s"}`,
        report.newVouchers && `${report.newVouchers} new voucher${report.newVouchers === 1 ? "" : "s"}`,
        report.matched && `${report.matched} linked to transactions`,
      ].filter(Boolean).join(" · ");
      setResultOk(!failure);
      setResult(failure ? [changes, failure].filter(Boolean).join(" · ") : `✓ ${changes || "Already up to date"}`);
      window.dispatchEvent(new Event(gmailRefreshRequested));
      onSyncComplete();
    } catch (error) {
      setResult(error instanceof Error ? error.message : "Gmail sync failed. Please retry.");
      setResultOk(false);
    } finally {
      setProgress(null);
      setSyncing(false);
    }
  }

  // ── Display helpers ─────────────────────────────────────────────────────
  function formatSyncTime(iso: string | null): string {
    if (!iso) return "Never";
    const d   = new Date(iso);
    const now = new Date();
    const diffMs   = now.getTime() - d.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    if (diffMins < 1)  return "Just now";
    if (diffMins < 60) return `${diffMins} min ago`;
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return `${diffHours}h ago`;
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays < 7)  return `${diffDays}d ago`;
    return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        {/* Last-sync indicator */}
        <div className="flex items-center gap-2 text-xs text-mist/50">
          <span className={`w-1.5 h-1.5 rounded-full ${lastSyncedAt ? "bg-emerald" : "bg-mist/20"}`} />
          <span>Last sync: <span className="text-mist/70">{formatSyncTime(lastSyncedAt)}</span></span>
        </div>

        <div className="flex-1" />

        {/* Sync dropdown: incremental "Sync now" + backfill windows. */}
        <div className="relative" ref={menuRef}>
          <button
            onClick={() => setMenuOpen(open => !open)}
            disabled={busy}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            className="flex items-center gap-2 px-4 py-1.5 rounded-lg bg-gold-shimmer text-ink text-xs font-semibold shadow-glow-gold hover:opacity-90 disabled:opacity-60 transition-all"
          >
            {busy ? (
              <>
                <svg className="w-3 h-3 animate-spin-slow" fill="none" viewBox="0 0 16 16">
                  <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="2" strokeDasharray="20 12" />
                </svg>
                Syncing…
              </>
            ) : (
              <>
                <svg className="w-3 h-3" fill="none" viewBox="0 0 16 16" stroke="currentColor" strokeWidth={2}>
                  <path d="M2 8a6 6 0 1 1 1.5 4M2 12V8h4" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                Sync Gmail
                <svg className="w-3 h-3 -mr-1" fill="none" viewBox="0 0 16 16" stroke="currentColor" strokeWidth={2}>
                  <path d="m4 6 4 4 4-4" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </>
            )}
          </button>

          {menuOpen && !busy && (
            <div
              role="menu"
              className="absolute right-0 mt-2 w-56 z-50 rounded-xl border border-rim bg-raised shadow-dropdown overflow-hidden"
            >
              <button
                role="menuitem"
                onClick={() => runSync()}
                className="w-full flex items-start gap-2.5 px-3 py-2.5 text-left hover:bg-hover transition-colors"
              >
                <svg className="w-3.5 h-3.5 mt-0.5 text-gold shrink-0" fill="none" viewBox="0 0 16 16" stroke="currentColor" strokeWidth={2}>
                  <path d="M2 8a6 6 0 1 1 1.5 4M2 12V8h4" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span>
                  <span className="block text-xs font-medium text-mist">Sync now</span>
                  <span className="block text-2xs text-mist/60">Just fetch what&apos;s new</span>
                </span>
              </button>

              <div className="px-3 pt-2 pb-1 text-2xs uppercase tracking-widest text-mist/55 border-t border-wire">
                Backfill
              </div>
              {BACKFILL_OPTIONS.map((opt) => (
                <button
                  key={opt.days}
                  role="menuitem"
                  onClick={() => runSync(opt.days)}
                  className="w-full flex items-center justify-between px-3 py-2 text-left hover:bg-hover transition-colors"
                >
                  <span className="text-xs text-mist/80">{opt.label}</span>
                  <span className="text-2xs text-mist/55 tabular-nums">{opt.days}d</span>
                </button>
              ))}
              <p className="px-3 py-2 text-2xs text-mist/55 border-t border-wire leading-relaxed">
                Backfill re-scans older emails (e.g. a newly-supported bank). No duplicates are ever created.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Progress / result area — shows under the button row, never above */}
      {progress && (
        <div className="text-xs text-mist/60 italic">{progress}</div>
      )}
      {result && (
        <div className={`text-xs ${resultOk ? "text-emerald" : "text-ruby"}`}>{result}</div>
      )}
    </div>
  );
}
