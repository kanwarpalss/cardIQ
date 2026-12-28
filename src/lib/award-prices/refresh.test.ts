import { describe, expect, it, vi } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FoundPrice } from "./evidence";
import * as lookup from "./lookup";
import { failureText, isRunning, MOST_PLACES, placesDue, planSave, pricesHealth, refreshPlace, WATCHED, type PriceRun, type SavedPrice } from "./refresh";

const NOW = Date.parse("2027-02-01T04:00:00Z");
const ago = (days: number) => new Date(NOW - days * 86400000).toISOString();
const run = (days: number, over: Partial<PriceRun> = {}): PriceRun => ({
  kind: "hotel", place: "SIN", trigger: "monthly", started_at: ago(days), finished_at: ago(days), ok: true, found: 5, summary: "5 prices confirmed", cost_usd: 0.01, ...over,
});
const found = (over: Partial<FoundPrice> = {}): FoundPrice => ({
  kind: "hotel", place: "SIN", style: "luxury", program: "marriott", title: "Made-up Palace", detail: "", stops: null, points: 50000, cash: 300, currency: "USD",
  moves: true, source_url: "https://example.com", source_title: "T", evidence: "made-up palace 50,000", checked_on: "2027-02-01", ...over,
});
const saved = (over: Partial<SavedPrice> = {}): SavedPrice => ({ ...found({ checked_on: "2027-01-01" }), price_key: "k", pending_points: null, ...over });
const due = (runs: PriceRun[]) => placesDue(runs, NOW).map((p) => `${p.kind}:${p.place}`);

describe("which places are due", () => {
  it("starts with every watched place, and leaves one alone for a month after a good check", () => {
    expect(due([])).toHaveLength(WATCHED.length);
    expect(due([run(29)])).not.toContain("hotel:SIN");
    expect(due([run(30)])).toContain("hotel:SIN");
  });

  it("doesn't slip a day when the daily job starts a few minutes earlier", () => {
    expect(due([run(30 - 0.01)])).toContain("hotel:SIN");
  });

  it("tries a failure again the next day, then weekly after three in a row", () => {
    const bad = (d: number) => run(d, { ok: false });
    expect(due([bad(0.5), run(31)])).not.toContain("hotel:SIN");
    expect(due([bad(1), run(31)])).toContain("hotel:SIN");
    expect(due([bad(2), bad(3), bad(4)])).not.toContain("hotel:SIN");
    expect(due([bad(7), bad(8), bad(9)])).toContain("hotel:SIN");
  });

  it("counts the button as a check, whatever order the runs come in", () => {
    expect(due([run(45), run(3, { trigger: "button" })])).not.toContain("hotel:SIN");
  });

  it("puts the longest-unchecked place first and keeps places KP looked up, up to a ceiling", () => {
    const list = due([run(40, { place: "coonoor" }), run(60)]);
    expect(list.at(-1)).toBe("hotel:coonoor");
    expect(list.at(-2)).toBe("hotel:SIN");
    expect(due(Array.from({ length: 200 }, (_, i) => run(40, { place: `town-${i}` })))).toHaveLength(MOST_PLACES);
  });

  it("stops treating a dead run as running", () => {
    expect(isRunning(run(0, { finished_at: null, started_at: new Date(NOW - 60000).toISOString() }), NOW)).toBe(true);
    expect(isRunning(run(0, { finished_at: null, started_at: new Date(NOW - 7 * 60000).toISOString() }), NOW)).toBe(false);
    expect(isRunning(run(0), NOW)).toBe(false);
  });
});

describe("what a check may write", () => {
  it("records a change with the price it replaced", () => {
    expect(planSave([found({ points: 58000 })], [saved()], [])).toMatchObject({ changed: 1, held: [], rows: [{ points: 58000, previous_points: 50000, checked_on: "2027-02-01" }] });
    expect(planSave([found()], [saved({ previous_points: 45000 })], [])).toMatchObject({ changed: 0, rows: [{ points: 50000, previous_points: 45000 }] });
  });

  it("holds a wild jump until a second check agrees, keeping the old price and date meanwhile", () => {
    const first = planSave([found({ points: 160000 })], [saved()], []);
    expect(first.held).toHaveLength(1);
    expect(first.rows[0]).toMatchObject({ points: 50000, checked_on: "2027-01-01", pending_points: 160000 });
    const held = saved({ pending_points: 160000 });
    expect(planSave([found({ points: 165000 })], [held], []).rows[0]).toMatchObject({ points: 165000, pending_points: null, previous_points: 50000 });
    expect(planSave([found({ points: 400000 })], [held], []).rows[0]).toMatchObject({ points: 50000, pending_points: 400000 });
    expect(planSave([found({ points: 51000 })], [held], []).rows[0]).toMatchObject({ points: 51000, pending_points: null });
    // Exactly three times is still believable; a drop is judged the same way.
    expect(planSave([found({ points: 150000 })], [saved()], []).held).toEqual([]);
    expect(planSave([found({ points: 16000 })], [saved()], []).held).toHaveLength(1);
  });

  it("judges a first check against the hand-checked seed too", () => {
    expect(planSave([found({ points: 500 })], [], [found({ checked_on: "2026-11-19" })]).held).toHaveLength(1);
  });
});

describe("one refresh, start to finish", () => {
  const fakeDb = () => {
    const log: { table: string; op: string; value: unknown }[] = [];
    const sb = { from: (table: string) => {
      const query: Record<string, unknown> = {};
      for (const m of ["select", "eq", "order"]) query[m] = () => query;
      query.range = () => query;
      query.single = async () => ({ data: { id: 7 }, error: null });
      query.then = (done: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(done);
      for (const op of ["insert", "update", "upsert"]) query[op] = (value: unknown) => { log.push({ table, op, value }); return query; };
      return query;
    } } as unknown as SupabaseClient;
    return { sb, log };
  };
  const place = { kind: "hotel" as const, place: "SIN" };

  it("a failed look-up writes no price, closes its run and keeps the cost", async () => {
    const { sb, log } = fakeDb();
    const spy = vi.spyOn(lookup, "lookUpPrices").mockRejectedValueOnce(new lookup.LookupError("The answer was cut off", 0.02));
    expect(await refreshPlace(sb, {} as Anthropic, "u", place, "button")).toMatchObject({ ok: false, found: 0, costUsd: 0.02 });
    expect(log.filter((l) => l.table === "award_prices")).toEqual([]);
    expect(log.at(-1)).toMatchObject({ table: "award_price_runs", op: "update", value: { ok: false, cost_usd: 0.02, finished_at: expect.any(String) } });
    spy.mockRestore();
  });

  it("calls it a failure when every price was thrown out, but not when none was published", async () => {
    const spy = vi.spyOn(lookup, "lookUpPrices");
    spy.mockResolvedValueOnce({ prices: [], rejected: ["X: quoted words aren't on the page"], pages: 2, costUsd: 0.01 });
    expect(await refreshPlace(fakeDb().sb, {} as Anthropic, "u", place, "monthly")).toMatchObject({ ok: false });
    spy.mockResolvedValueOnce({ prices: [], rejected: [], pages: 2, costUsd: 0.01 });
    expect(await refreshPlace(fakeDb().sb, {} as Anthropic, "u", place, "monthly")).toMatchObject({ ok: true, summary: "No published prices found" });
    spy.mockResolvedValueOnce({ prices: [found()], rejected: [], pages: 2, costUsd: 0.01 });
    const { sb, log } = fakeDb();
    expect(await refreshPlace(sb, {} as Anthropic, "u", place, "monthly")).toMatchObject({ ok: true, found: 1 });
    expect(log.find((l) => l.table === "award_prices")).toMatchObject({ op: "upsert", value: [{ user_id: "u", points: 50000 }] });
    spy.mockRestore();
  });

  it("explains failures in words, never showing a key", () => {
    expect(failureText({ status: 401, message: "invalid x-api-key" })).toMatch(/key was refused/);
    expect(failureText({ status: 400, message: "web search is not enabled" })).toMatch(/switched off/);
    expect(failureText(new Error("Your credit balance is too low"))).toMatch(/out of credit/);
    expect(failureText({ status: 529, message: "overloaded" })).toMatch(/busy/);
    expect(failureText(new Error("Request was aborted."))).toMatch(/too long/);
  });
});

describe("the health line", () => {
  it("speaks up when the monthly job never ran, fails, or stopped", () => {
    expect(pricesHealth([run(1, { trigger: "button" })], NOW)).toMatchObject({ ok: false, text: expect.stringMatching(/hasn’t run/) });
    expect(pricesHealth([run(1, { ok: false, summary: "Your Anthropic account is out of credit." })], NOW)).toMatchObject({ ok: false, text: expect.stringMatching(/out of credit/) });
    expect(pricesHealth([run(38)], NOW).ok).toBe(false);
    expect(pricesHealth([run(20)], NOW).ok).toBe(true);
  });
});
