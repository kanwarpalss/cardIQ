import { expect, it } from "vitest";
import { isStatementDay, statementOptions } from "./statement-periods";

const windows = (day: number, today: string, firstTxnDay?: string) =>
  statementOptions(day, today, firstTxnDay).map(({ value, from, to }) => [value, from, to]);

it("clamps leap February and starts the next cycle on March 1", () => {
  expect(windows(31, "2024-03-01", "2024-01-31")).toEqual([
    ["current", "2024-03-01", "2024-03-01"],
    ["2024-02", "2024-02-01", "2024-02-29"],
    ["2024-01", "2024-01-01", "2024-01-31"],
  ]);
});

it("keeps the entire closing day in the ending cycle", () => {
  expect(windows(31, "2025-02-28", "2025-01-31")).toEqual([
    ["current", "2025-02-01", "2025-02-28"],
    ["2025-01", "2025-01-01", "2025-01-31"],
  ]);
  expect(windows(31, "2025-03-01", "2025-01-31").slice(0, 2)).toEqual([
    ["current", "2025-03-01", "2025-03-01"],
    ["2025-02", "2025-02-01", "2025-02-28"],
  ]);
});

it("crosses years and includes the earliest cycle with card activity", () => {
  expect(windows(15, "2026-01-14", "2025-11-16")).toEqual([
    ["current", "2025-12-16", "2026-01-14"],
    ["2025-12", "2025-11-16", "2025-12-15"],
  ]);
});

it.each([undefined, "2026-02-30", "2026-03-01", "2026-01-16"])(
  "keeps the current option when no valid activity precedes it (%s)", firstTxnDay => {
    expect(windows(15, "2026-01-20", firstTxnDay)).toEqual([["current", "2026-01-16", "2026-01-20"]]);
  },
);

it("rejects impossible range inputs", () => {
  expect(windows(15, "2026-02-30", "2026-01-01")).toEqual([]);
  expect(windows(32, "2026-02-28", "2026-01-01")).toEqual([]);
});

it.each([undefined, null, "15", {}, [], 0, -1, 32, 15.5, NaN, Infinity])(
  "rejects a non-integer or out-of-range closing day (%s)", value => expect(isStatementDay(value)).toBe(false),
);
