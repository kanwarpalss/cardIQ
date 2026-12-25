import { createHash } from "node:crypto";
import type { RewardAlert, RewardsReport } from "./types";

export type NoticeDecision = "dismissed" | "resolved";
export type RewardNotice = { key: string; alert: RewardAlert; decision: NoticeDecision | null };

function evidenceKey(alert: RewardAlert) {
  // The countdown changes daily. A new balance, issuer notice or expiry is
  // different evidence and should be visible even after the old alert was closed.
  const evidence = alert.detail.replace(
    /\s+(?:\d+ days? left\.|Recorded deadline has passed; current status needs checking\.) \(As of \d{4}-\d{2}-\d{2}\.\)$/,
    "",
  );
  return createHash("sha256").update(JSON.stringify([
    alert.id, alert.title, evidence, alert.on, alert.url, alert.source_at,
  ])).digest("hex");
}

export function rewardNotices(report: RewardsReport, health: { ok: boolean; text: string }): RewardNotice[] {
  const errors: RewardAlert[] = report.errors.map(detail => ({
    id: "rewards-check-error", severity: "warning", title: "Rewards check needs attention", detail,
  }));
  if (!health.ok && errors.length === 0 && health.text !== "Rewards check running") {
    errors.push({ id: "rewards-check-health", severity: "warning", title: health.text, detail: "" });
  }
  return [...new Map([...report.alerts, ...errors].map(alert => {
    const key = evidenceKey(alert);
    return [key, { key, alert, decision: null }];
  })).values()];
}
