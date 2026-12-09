"use client";

import { useEffect, useState } from "react";
import type { RewardAlert, RewardsReport } from "@/lib/rewards/types";
import { expiryDays } from "@/lib/rewards/dates";

type WatchData = { report: RewardsReport; health: { ok: boolean; text: string } };

export function alertNotificationKey(alert: RewardAlert, now: Date): string {
  const d = alert.on ? expiryDays(alert.on, now) : null;
  const threshold = d == null ? "notice" : d < 0 ? "passed" : [0, 1, 3, 7, 14, 30, 60].find((n) => d <= n) ?? "later";
  return `${alert.id}:${threshold}`;
}

export function RewardsWatchView({ data, expanded = false }: { data: WatchData; expanded?: boolean }) {
  const { report, health } = data;
  const urgent = report.alerts.filter((a) => a.severity === "urgent").length;
  const visible = report.alerts.slice(0, 3);
  return (
    <section aria-label="Automatic rewards updates" className="mx-4 sm:mx-6 mt-4 rounded-xl border border-amber/30 bg-surface px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className={health.ok ? "text-mist/65" : "text-amber"}>{health.text}</span>
        <span className="text-xs text-mist/55">{urgent > 0 ? `${urgent} urgent · ` : ""}{report.alerts.length} alerts · daily updates</span>
      </div>
      {report.alerts[0] && !expanded ? <p className="mt-1 break-words text-amber">{report.alerts[0].title}</p> : null}
      <details className="mt-2" open={expanded || undefined}>
        <summary className="cursor-pointer text-xs text-gold">Rewards alerts and source coverage</summary>
        <p className="mt-2 text-xs text-mist/55">Email balances are dated snapshots. Missing expiry and unconfirmed voucher usage remain unknown.</p>
        <div className="mt-3 space-y-3">
          {visible.map((a) => <AlertRow key={a.id} alert={a} />)}
          {report.alerts.length > 3 ? <details><summary className="cursor-pointer text-xs text-gold">All {report.alerts.length} alerts</summary>
            <div className="mt-3 space-y-3">{report.alerts.slice(3).map((a) => <AlertRow key={a.id} alert={a} />)}</div>
          </details> : null}
        </div>
        <details className="mt-3 text-xs text-mist/65"><summary className="cursor-pointer">Last checks and coverage</summary>
          <p className="mt-2 break-words">{report.summary}</p>
          {report.errors.map((e, i) => <p key={i} className="mt-1 break-words text-amber">{e}</p>)}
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

function AlertRow({ alert }: { alert: RewardAlert }) {
  return <div className="border-l-2 border-amber/50 pl-3">
    <p className="break-words text-mist/90"><span className="mr-2 text-xs uppercase text-amber">{alert.severity}</span>{alert.title}</p>
    <p className="mt-0.5 break-words text-xs text-mist/60">{alert.detail}</p>
    {alert.url ? <a className="text-xs text-gold underline" target="_blank" rel="noopener noreferrer" href={alert.url}>Source</a> : null}
  </div>;
}

export default function RewardsWatch({ expanded = false }: { expanded?: boolean }) {
  const [data, setData] = useState<WatchData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [permission, setPermission] = useState<NotificationPermission | null>(null);
  useEffect(() => {
    let active = true;
    const abort = new AbortController();
    if ("Notification" in window) setPermission(Notification.permission);
    const refresh = async () => {
      if (document.visibilityState === "hidden") return;
      try {
        const res = await fetch("/api/rewards/automation", { cache: "no-store", signal: abort.signal });
        if (res.status === 401) return;
        if (!res.ok) throw new Error("Rewards updates could not be checked. Source freshness is unknown.");
        const next = await res.json() as WatchData;
        if (!active) return;
        setData(next); setError(null);
        if ("Notification" in window && Notification.permission === "granted") {
          const now = new Date();
          for (const a of next.report.alerts.filter((a) => a.severity === "urgent").slice(0, 3)) {
            const key = `cardiq-rewards:${alertNotificationKey(a, now)}`;
            try {
              if (localStorage.getItem(key)) continue;
              new Notification("cardIQ rewards alert", { body: a.title, tag: a.id });
              localStorage.setItem(key, now.toISOString());
            } catch { /* Optional browser delivery; persistent in-app alerts remain visible. */ }
          }
        }
      } catch (e) { if (active && !abort.signal.aborted) setError((e as Error).message); }
    };
    const onVisible = () => { void refresh(); };
    void refresh();
    const timer = window.setInterval(onVisible, 60000);
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => { active = false; abort.abort(); window.clearInterval(timer);
      window.removeEventListener("focus", onVisible); document.removeEventListener("visibilitychange", onVisible); };
  }, []);

  return <>
    {data ? <RewardsWatchView data={data} expanded={expanded} /> : null}
    {error ? <p role="status" className="mx-4 sm:mx-6 mt-3 rounded-xl border border-amber/30 px-4 py-2 text-xs text-amber">{error}</p> : null}
    {expanded && permission === "default" ? <button className="mx-4 sm:mx-6 mt-2 text-xs text-gold underline" onClick={async () => {
      setPermission(await Notification.requestPermission());
    }}>Enable browser alerts while cardIQ is open</button> : null}
  </>;
}
