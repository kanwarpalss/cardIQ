import { expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RewardsWatchView, alertNotificationKey } from "../RewardsWatch";
import { emptyRewardsState } from "@/lib/rewards/types";
import { rewardNotices } from "@/lib/rewards/alert-decisions";

it("renders the whole voucher row without claiming its face value is confirmed unused", () => {
  const report = emptyRewardsState("test");
  report.alerts = [{ id: "v1", severity: "urgent", title: "Example: voucher expiry 2026-12-10",
    detail: "Issued face value ₹2,199. Unused balance is not confirmed. 2 days left.", on: "2026-12-10", url: "https://mail.google.com/mail/u/0/#all/example" }];
  const health = { ok: false, text: "Rewards updates are overdue" };
  const text = renderToStaticMarkup(createElement(RewardsWatchView, { expanded: true, data: { report, health, notices: rewardNotices(report, health), decisionsAvailable: true } }));
  expect(text).toContain("Rewards updates are overdue"); expect(text).toContain("1 urgent");
  expect(text).toContain("voucher expiry 2026-12-10"); expect(text).toContain("Issued face value ₹2,199. Unused balance is not confirmed. 2 days left.");
  expect(text).toContain("Missing expiry and unconfirmed voucher usage remain unknown");
});
it("hides rewards alerts across cardIQ and leaves a restore action in Rewards", () => {
  const report = emptyRewardsState("test");
  report.alerts = [{ id: "v1", severity: "urgent", title: "Voucher expiry", detail: "Balance unknown." }];
  const health = { ok: true, text: "Rewards checked" };
  const data = { report, health, notices: rewardNotices(report, health), decisionsAvailable: true };
  const visible = renderToStaticMarkup(createElement(RewardsWatchView, { data, onVisibilityChange: () => {} }));
  expect(visible).toContain("Hide in-app alerts");
  expect(visible).toContain("Voucher expiry");
  expect(renderToStaticMarkup(createElement(RewardsWatchView, { data, inAppHidden: true }))).toBe("");
  const hidden = renderToStaticMarkup(createElement(RewardsWatchView, { expanded: true, data, inAppHidden: true }));
  expect(hidden).toContain("Show in-app alerts");
  expect(hidden).not.toContain("Voucher expiry");
});
it("a failed official check keeps its successful-check date and its failure visible together", () => {
  const report = emptyRewardsState("test");
  report.rules = [{ key: "test", name: "Example", url: "https://example.test/terms", checked_at: "2026-11-01T00:00:00Z", attempted_at: "2026-12-08T00:00:00Z", excerpt: "Old policy", hash: "old", error: "HTTP 403" }];
  const health = { ok: false, text: "Source check failed" };
  const text = renderToStaticMarkup(createElement(RewardsWatchView, { expanded: true, data: { report, health, notices: rewardNotices(report, health), decisionsAvailable: true } }));
  expect(text).toContain("last read 2026-11-01"); expect(text).toContain("source unavailable"); expect(text).toContain("HTTP 403");
});
it("groups voucher deadlines and unassigned rewards emails without duplicating the preview row", () => {
  const report = emptyRewardsState("test");
  report.alerts = [
    { id: "voucher:1", severity: "urgent", title: "First voucher deadline", detail: "Unknown balance" },
    { id: "voucher:2", severity: "warning", title: "Second voucher deadline", detail: "Unknown balance" },
    { id: "notice:1", severity: "warning", title: "Programme email", detail: "No personal amount" },
  ];
  const health = { ok: true, text: "Rewards checked" };
  const data = { report, health, notices: rewardNotices(report, health), decisionsAvailable: true };
  const preview = renderToStaticMarkup(createElement(RewardsWatchView, { data }));
  expect(preview.split("First voucher deadline")).toHaveLength(2);
  const full = renderToStaticMarkup(createElement(RewardsWatchView, { data, expanded: true }));
  expect(full).toContain("Voucher expiry (2)");
  expect(full).toContain("Other rewards emails (1)");
});
it("browser notification identity advances at expiry warning thresholds", () => {
  const a = { id: "v1", severity: "urgent" as const, title: "Voucher", detail: "Unknown unused value", on: "2026-12-10" };
  expect(alertNotificationKey(a, new Date("2026-12-07T12:00:00Z"))).toBe("v1:3");
  expect(alertNotificationKey(a, new Date("2026-12-09T12:00:00Z"))).toBe("v1:1");
  expect(alertNotificationKey(a, new Date("2026-12-10T12:00:00Z"))).toBe("v1:0");
});
