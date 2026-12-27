import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SpendFilterPanel from "./SpendFilterPanel";
import { readStatementChoice, saveClosingDay } from "@/lib/statement-spend-cache";

type Statement = NonNullable<ComponentProps<typeof SpendFilterPanel>["statement"]>;
const noop = () => {};
const period = { value: "2026-11", label: "Nov 2026", from: "2026-10-16", to: "2026-11-15" };
function filters(statement: Partial<Statement>) {
  return renderToStaticMarkup(createElement(SpendFilterPanel, {
    search: "", onSearchChange: noop, from: "", to: "", onPeriodChange: noop,
    merchant: null, merchants: [], onMerchantChange: noop, category: null, categories: [], onCategoryChange: noop,
    subcategory: null, subcategories: [], onSubcategoryChange: noop,
    amountMin: "", amountMax: "", onAmountMinChange: noop, onAmountMaxChange: noop, amountError: null,
    selectedCards: new Set(["1234"]), cards: [], onToggleCard: noop,
    txnType: "all", onTxnTypeChange: noop, resultCount: 0, onReset: noop,
    statement: {
      cardId: "card-a", state: "ready", error: null, periods: [period], active: undefined, day: null, suggestedDay: null,
      onSelect: noop, onSaveDay: async () => null, onRetry: noop, ...statement,
    },
  }));
}

describe("statement months in the Spend filters", () => {
  it("offers the months straight away when the dates came from email", () => {
    const html = filters({});
    expect(html).toContain("Nov 2026");
    expect(html).not.toMatch(/closing day/i);
  });
  it.each([["loading", null], ["error", "Couldn't read statement dates from Gmail. Please retry."]] as const)(
    "never asks for a day while Gmail is %s", (state, error) => {
      const html = filters({ state, error, periods: [] });
      expect(html).not.toMatch(/closing day/i);
      if (error) expect(html).toContain("Retry");
    });
  it("asks once, with the bank's own hint, when no email names the card", () => {
    const html = filters({ state: "ask", periods: [], suggestedDay: 22 });
    expect(html).toContain("No statement email names this card.");
    expect(html).toContain("Yes, the 22nd");
  });
  it("lets a typed day be changed", () => {
    expect(filters({ day: 22 })).toContain("Edit closing day");
  });
});

describe("saving a closing day", () => {
  const saved = new Map<string, string>();
  beforeEach(() => {
    saved.clear();
    vi.stubGlobal("localStorage", {
      get length() { return saved.size; },
      key: (i: number) => [...saved.keys()][i] ?? null,
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => void saved.set(key, value),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("sends the day and reports success", async () => {
    const fetched = vi.fn(async () => new Response(JSON.stringify({ accounts: [] })));
    vi.stubGlobal("fetch", fetched);
    expect(await saveClosingDay("card-b", 22)).toBeNull();
    expect(fetched).toHaveBeenCalledWith("/api/cards/statement-spend?day=card-b%3A22");
    expect(readStatementChoice("card-b")).toEqual({ day: 22, period: "current" });
  });
  it("says so when the statements then fail to load, even with older ones on screen", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: "down" }), { status: 503 }));
    expect(await saveClosingDay("card-b", 21)).toMatch(/couldn't load/i);
  });
  it("says so when the browser blocks storage", async () => {
    vi.spyOn(console, "warn").mockImplementation(noop);
    vi.stubGlobal("localStorage", { setItem: () => { throw new Error("blocked"); } });
    expect(await saveClosingDay("card-b", 22)).toMatch(/won't save/i);
  });
});
