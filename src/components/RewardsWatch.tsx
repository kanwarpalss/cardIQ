"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RewardAlert, RewardsReport } from "@/lib/rewards/types";
import type { NoticeDecision, RewardNotice } from "@/lib/rewards/alert-decisions";
import { expiryDays } from "@/lib/rewards/dates";

type WatchData = {
  report: RewardsReport;
  health: { ok: boolean; text: string };
  notices: RewardNotice[];
  decisionsAvailable: boolean;
};
type SetDecision = (notice: RewardNotice, decision: NoticeDecision | null) => void;
const link = "min-h-9 inline-flex items-center px-1 text-xs text-gold underline disabled:opacity-50";
const deliveryKey = "cardiq-rewards:browser-muted";

export function alertNotificationKey(alert: RewardAlert, now: Date): string {
  const d = alert.on ? expiryDays(alert.on, now) : null;
  const threshold = d == null ? "notice" : d < 0 ? "passed" : [0, 1, 3, 7, 14, 30, 60].find((n) => d <= n) ?? "later";
  return `${alert.id}:${threshold}`;
}

export function RewardsWatchView({ data, expanded = false, onDecision, busy, saveError, onDismissError }: {
  data: WatchData; expanded?: boolean; onDecision?: SetDecision; busy?: boolean;
  saveError?: string | null; onDismissError?: () => void;
}) {
  const { report, health } = data;
  const open = data.notices.filter(row => !row.decision);
  const closed = data.notices.filter(row => row.decision);
  const urgent = open.filter(row => row.alert.severity === "urgent").length;
  const renderRow = (notice: RewardNotice) => <AlertRow key={notice.key} notice={notice} busy={busy}
    onDecision={data.decisionsAvailable ? onDecision : undefined} />;
  if (!expanded && open.length === 0 && !saveError) return null;
  return (
    <section aria-label="Automatic rewards updates" className="mx-4 sm:mx-6 mt-4 rounded-xl border border-amber/30 bg-surface px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="text-mist/85 font-medium">Rewards alerts</span>
        <span className="text-xs text-mist/65">{urgent > 0 ? `${urgent} urgent · ` : ""}{open.length} open</span>
      </div>
      {saveError && <p role="alert" className="mt-2 text-xs text-ruby">{saveError}
        <button type="button" className={link} onClick={onDismissError}>Dismiss error</button>
      </p>}
      {open[0] && !expanded ? <div className="mt-2">{renderRow(open[0])}</div> : null}
      <details className="mt-2" open={expanded || undefined}>
        <summary className="cursor-pointer text-xs text-gold">{expanded ? "Alerts and source coverage" : "More alerts and options"}</summary>
        <div className="mt-3 space-y-3">
          {open.slice(expanded ? 0 : 1).map(renderRow)}
          {open.length === 0 && <p className="text-xs text-mist/65">No alerts need your attention.</p>}
          {!data.decisionsAvailable && <p className="text-xs text-amber">Saving alert decisions is temporarily unavailable.</p>}
          {closed.length > 0 && <details className="text-xs text-mist/65">
            <summary className="cursor-pointer">Closed alerts ({closed.length})</summary>
            <div className="mt-3 space-y-3">{closed.map(renderRow)}</div>
          </details>}
        </div>
        <details className="mt-3 text-xs text-mist/65"><summary className="cursor-pointer">Last checks and coverage</summary>
          <p className={health.ok ? "mt-2" : "mt-2 text-amber"}>{health.text}</p>
          <p className="mt-2 break-words">{report.summary}</p>
          <p className="mt-2">Email balances are dated snapshots. Missing expiry and unconfirmed voucher usage remain unknown.</p>
          <div className="mt-3 space-y-2">{report.coverage.map((c, i) => <p key={`${c.name}:${i}`} className="break-words">
            <strong>{c.name}</strong> · as of {c.as_of ?? "unknown"}<br />{c.message}
          </p>)}</div>
          <div className="mt-3 space-y-2">{report.rules.map((r) => <details key={r.key}>
            <summary className="cursor-pointer break-words">{r.name} rules · {r.checked_at ? `last read ${r.checked_at.slice(0, 10)}` : "not read yet"}{r.error ? " · source unavailable" : ""}</summary>
            <a href={r.url} target="_blank" rel="noopener noreferrer" className="text-gold underline">Official terms</a>
            {r.error ? <p className="text-amber">{r.error}</p> : null}
            <p className="mt-1 whitespace-pre-line break-words">{r.excerpt}</p>
          </details>)}</div>
        </details>
      </details>
    </section>
  );
}

function AlertRow({ notice, onDecision, busy }: { notice: RewardNotice; onDecision?: SetDecision; busy?: boolean }) {
  const { alert, decision } = notice;
  return <div className="border-l-2 border-amber/50 pl-3">
    <p className="break-words text-mist/90"><span className="mr-2 text-xs capitalize text-amber">{decision ?? alert.severity}</span>{alert.title}</p>
    <p className="mt-0.5 break-words text-xs text-mist/60">{alert.detail}</p>
    <div className="flex flex-wrap items-center gap-x-3">
      {alert.url && <a className={link} target="_blank" rel="noopener noreferrer" href={alert.url}>Open source</a>}
      {onDecision && (decision
        ? <button type="button" className={link} disabled={busy} onClick={() => onDecision(notice, null)}>Reopen</button>
        : <>
          <button type="button" className={link} disabled={busy} onClick={() => onDecision(notice, "resolved")}>Mark resolved</button>
          <button type="button" className={link} disabled={busy} onClick={() => onDecision(notice, "dismissed")}>Dismiss</button>
        </>)}
    </div>
  </div>;
}

export default function RewardsWatch({ expanded = false, onOpen }: { expanded?: boolean; onOpen?: () => void }) {
  const [data, setData] = useState<WatchData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hiddenError, setHiddenError] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [muted, setMuted] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission | null>(null);
  const generation = useRef(0);
  const saving = useRef(false);
  const browserNotices = useRef(new Map<string, Notification>());
  const openRewards = useRef(onOpen);
  useEffect(() => { openRewards.current = onOpen; }, [onOpen]);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (saving.current || document.visibilityState === "hidden") return;
    const version = ++generation.current;
    try {
      const res = await fetch("/api/rewards/automation", { cache: "no-store", signal });
      if (res.status === 401) return;
      if (!res.ok) throw new Error("Rewards updates could not be checked. Please retry.");
      const next = await res.json() as WatchData;
      if (!signal?.aborted && version === generation.current) {
        setData(next); setError(null); setHiddenError(false);
      }
    } catch (e) {
      if (!signal?.aborted && version === generation.current) setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    const abort = new AbortController();
    if ("Notification" in window) setPermission(Notification.permission);
    try { setMuted(localStorage.getItem(deliveryKey) === "1"); } catch { /* browser storage unavailable */ }
    const onVisible = () => { void refresh(abort.signal); };
    onVisible();
    const timer = window.setInterval(onVisible, 60000);
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => { abort.abort(); window.clearInterval(timer);
      window.removeEventListener("focus", onVisible); document.removeEventListener("visibilitychange", onVisible); };
  }, [refresh]);

  useEffect(() => {
    const open = (data?.notices ?? []).filter(row => !row.decision && row.alert.severity === "urgent").slice(0, 3);
    const displayed = browserNotices.current;
    for (const [key, notification] of displayed) {
      if (muted || !open.some(row => row.key === key)) { notification.close(); displayed.delete(key); }
    }
    if (muted || permission !== "granted" || !data?.decisionsAvailable) return;
    const now = new Date();
    for (const row of open) {
      const key = `cardiq-rewards:${row.key}:${alertNotificationKey(row.alert, now)}`;
      try {
        if (localStorage.getItem(key)) continue;
        const note = new Notification("cardIQ rewards alert", { body: row.alert.title, tag: row.key });
        note.onclick = () => { window.focus(); openRewards.current?.(); note.close(); };
        displayed.get(row.key)?.close();
        displayed.set(row.key, note);
        localStorage.setItem(key, now.toISOString());
      } catch { /* Optional browser delivery; the in-app alert remains available. */ }
    }
  }, [data, muted, permission]);

  async function decide(notice: RewardNotice, decision: NoticeDecision | null) {
    if (saving.current) return;
    saving.current = true; generation.current++;
    setBusy(true); setSaveError(null);
    try {
      const res = await fetch("/api/rewards/automation", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: notice.key, decision }),
      });
      if (!res.ok) throw new Error();
      setData(previous => previous && ({
        ...previous, notices: previous.notices.map(row => row.key === notice.key ? { ...row, decision } : row),
      }));
    } catch {
      setSaveError("Couldn't save this alert action. Please retry.");
    } finally { saving.current = false; setBusy(false); }
  }

  function toggleDelivery() {
    const next = !muted;
    setMuted(next);
    try { localStorage.setItem(deliveryKey, next ? "1" : "0"); } catch { /* session preference still applies */ }
  }

  return <>
    {data ? <RewardsWatchView data={data} expanded={expanded} onDecision={(notice, decision) => void decide(notice, decision)}
      busy={busy} saveError={saveError} onDismissError={() => setSaveError(null)} /> : null}
    {error && !hiddenError && <div role="alert" className="mx-4 sm:mx-6 mt-3 rounded-xl border border-amber/30 px-4 py-2 text-xs text-amber">
      <p>{error}</p>
      <div className="flex flex-wrap gap-3">
        <button type="button" className={link} onClick={() => void refresh()}>Retry</button>
        <button type="button" className={link} onClick={() => setHiddenError(true)}>Dismiss</button>
      </div>
    </div>}
    {expanded && permission === "default" ? <button className={`mx-4 sm:mx-6 ${link}`} onClick={async () => {
      setPermission(await Notification.requestPermission());
    }}>Enable browser alerts while cardIQ is open</button> : null}
    {expanded && permission === "granted" && <button type="button" className={`mx-4 sm:mx-6 ${link}`} onClick={toggleDelivery}>
      {muted ? "Resume browser alerts" : "Pause browser alerts"}
    </button>}
  </>;
}
