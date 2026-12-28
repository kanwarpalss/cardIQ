import { describe, expect, it } from "vitest";
import { pricesDidNotRun, pricesReport } from "./report";

const NOW = new Date("2027-01-10T04:00:00Z");
const good = { name: "Singapore", ok: true, summary: "9 prices confirmed" };
const bad = { name: "Hanoi", ok: false, summary: "Your Anthropic account is out of credit." };

describe("the price job's report", () => {
  it("is good when nothing was due, and when some places worked", () => {
    expect(pricesReport([], 0, null, NOW)).toMatchObject({ ok: true, last_good: NOW.toISOString() });
    const r = pricesReport([good, bad], 12, "old", NOW);
    expect(r).toMatchObject({ check: "cardiq-prices", ok: true, last_good: NOW.toISOString() });
    expect(r.summary).toBe("Checked points prices for 1 of 2 places. 12 more wait for the next run. Hanoi: Your Anthropic account is out of credit.");
  });

  it("goes red, and keeps the last good date, when every place failed or it never ran", () => {
    expect(pricesReport([bad], 0, "2027-01-02T04:00:00Z", NOW)).toMatchObject({ ok: false, last_good: "2027-01-02T04:00:00Z" });
    expect(pricesDidNotRun("no key", null, NOW)).toMatchObject({ ok: false, last_good: null, summary: "Did not run: no key" });
  });
});
