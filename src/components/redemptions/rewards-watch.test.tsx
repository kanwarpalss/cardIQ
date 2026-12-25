import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { RewardsWatchView, alertNotificationKey } from "../RewardsWatch";
import { emptyRewardsState } from "@/lib/rewards/types";
import { rewardNotices } from "@/lib/rewards/alert-decisions";

it("renders the whole voucher row without claiming its face value is confirmed unused", () => {
  const report = emptyRewardsState("test");
  report.alerts = [{ id: "v1", severity: "urgent", title: "Example: voucher expiry 2026-12-10",
    detail: "Issued face value ₹2,199. Unused balance is not confirmed. 2 days left.", on: "2026-12-10", url: "https://mail.google.com/mail/u/0/#all/example" }];
  const health = { ok: false, text: "Rewards updates are overdue" };
  const text = renderToStaticMarkup(<RewardsWatchView expanded data={{ report, health, notices: rewardNotices(report, health), decisionsAvailable: true }} />);
  expect(text).toContain("Rewards updates are overdue"); expect(text).toContain("1 urgent");
  expect(text).toContain("voucher expiry 2026-12-10"); expect(text).toContain("Issued face value ₹2,199. Unused balance is not confirmed. 2 days left.");
  expect(text).toContain("Missing expiry and unconfirmed voucher usage remain unknown");
});
it("a failed official check keeps its successful-check date and its failure visible together", () => {
  const report = emptyRewardsState("test");
  report.rules = [{ key: "test", name: "Example", url: "https://example.test/terms", checked_at: "2026-11-01T00:00:00Z", attempted_at: "2026-12-08T00:00:00Z", excerpt: "Old policy", hash: "old", error: "HTTP 403" }];
  const health = { ok: false, text: "Source check failed" };
  const text = renderToStaticMarkup(<RewardsWatchView expanded data={{ report, health, notices: rewardNotices(report, health), decisionsAvailable: true }} />);
  expect(text).toContain("last read 2026-11-01"); expect(text).toContain("source unavailable"); expect(text).toContain("HTTP 403");
});
it("browser notification identity advances at expiry warning thresholds", () => {
  const a = { id: "v1", severity: "urgent" as const, title: "Voucher", detail: "Unknown unused value", on: "2026-12-10" };
  expect(alertNotificationKey(a, new Date("2026-12-07T12:00:00Z"))).toBe("v1:3");
  expect(alertNotificationKey(a, new Date("2026-12-09T12:00:00Z"))).toBe("v1:1");
  expect(alertNotificationKey(a, new Date("2026-12-10T12:00:00Z"))).toBe("v1:0");
});
