import { expect, it, vi } from "vitest";
import { nextRewardsWakeDelay, runRewardsWorker } from "./worker";
it("wakes at the next India-hour boundary, including the last millisecond", () => {
  expect(nextRewardsWakeDelay(Date.parse("2026-12-09T02:30:00Z"))).toBe(3600000);
  expect(nextRewardsWakeDelay(Date.parse("2026-12-09T02:29:59.999Z"))).toBe(1);
  expect(() => nextRewardsWakeDelay(NaN)).toThrow();
});
it("never starts or schedules another cycle while a long scan is running", async () => {
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => { finish = resolve; });
  const run = vi.fn().mockReturnValueOnce(pending).mockResolvedValue(undefined);
  const wait = vi.fn().mockResolvedValue(undefined);
  const task = runRewardsWorker({ run, wait, now: () => Date.parse("2026-12-09T03:45:00Z"), reportError: vi.fn() }, 2);
  await Promise.resolve(); expect(run).toHaveBeenCalledTimes(1); expect(wait).not.toHaveBeenCalled();
  finish(); await task; expect(run).toHaveBeenCalledTimes(2); expect(wait).toHaveBeenCalledWith(2700000);
});
it("reports a failed scan and waits before retrying instead of silently succeeding or spinning", async () => {
  const error = new Error("injected source failure");
  const run = vi.fn().mockRejectedValueOnce(error).mockResolvedValue(undefined);
  const reportError = vi.fn(), wait = vi.fn().mockResolvedValue(undefined);
  await runRewardsWorker({ run, wait, now: () => 0, reportError }, 2);
  expect(reportError).toHaveBeenCalledWith(error); expect(wait).toHaveBeenCalledTimes(1); expect(run).toHaveBeenCalledTimes(2);
});
