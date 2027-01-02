import { expect, it } from "vitest";
import { describeRefreshJob, shouldRefresh, type RefreshJob } from "./refresh-jobs";

const now = new Date("2027-01-02T04:30:00.000Z");
const at = (delta: number) => new Date(now.getTime() + delta).toISOString();
const job = (fields: Partial<RefreshJob> = {}): RefreshJob => ({
  requested_at: null, started_at: null, finished_at: null, last_success_at: null,
  last_change_at: null, error_message: null, lease_until: null, ...fields,
});

it("does not start a second job until the previous owner's lease expires", () => {
  const queued = job({ requested_at: at(-30_000), lease_until: at(1) });
  expect(shouldRefresh(queued, now)).toBe(false);
  expect(describeRefreshJob(queued, now).phase).toBe("running");
  expect(shouldRefresh(queued, new Date(at(1)))).toBe(true);
  expect(describeRefreshJob(queued, new Date(at(1))).phase).toBe("queued");
});

it("waits a full 30 minutes after a successful empty refresh", () => {
  expect(shouldRefresh(job({ last_success_at: at(-30 * 60_000 + 1) }), now)).toBe(false);
  expect(shouldRefresh(job({ last_success_at: at(-30 * 60_000) }), now)).toBe(true);
});

it("backs off a failed refresh but honors an explicit retry", () => {
  const failed = job({ error_message: "Fixture", finished_at: at(-15 * 60_000 + 1) });
  expect(describeRefreshJob(failed, now)).toMatchObject({ phase: "failed", error: "Fixture" });
  expect(shouldRefresh(failed, now)).toBe(false);
  expect(shouldRefresh({ ...failed, requested_at: at(0) }, now)).toBe(true);
  expect(shouldRefresh(failed, new Date(at(1)))).toBe(true);
});
