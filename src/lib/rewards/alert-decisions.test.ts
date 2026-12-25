import { expect, it } from "vitest";
import { rewardNotices } from "./alert-decisions";
import { emptyRewardsState } from "./types";

it("retains the decision key across countdown and daily scans, but resurfaces changed evidence", () => {
  const report = emptyRewardsState("owner");
  const health = { ok: true, text: "Checked just now" };
  const alert = { id: "voucher:synthetic", severity: "urgent" as const, title: "Voucher expires",
    detail: "Balance unknown. 2 days left. (As of 2026-12-26.)", on: "2026-12-28" };
  report.alerts = [alert];
  const [before] = rewardNotices(report, health);
  report.finished_at = "2026-12-27T00:00:00Z";
  report.alerts = [{ ...alert, detail: "Balance unknown. 1 day left. (As of 2026-12-27.)" }];
  expect(rewardNotices(report, health)[0].key).toBe(before.key);
  report.alerts = [{ ...alert, detail: "Changed balance evidence. 1 day left. (As of 2026-12-27.)" }];
  expect(rewardNotices(report, health)[0].key).not.toBe(before.key);
  report.alerts = [{ ...alert, on: "2027-01-05" }];
  expect(rewardNotices(report, health)[0].key).not.toBe(before.key);
});
