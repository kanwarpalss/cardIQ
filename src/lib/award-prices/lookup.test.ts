import { describe, expect, it, vi } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import type { Pages } from "./evidence";
import { collectPages, costOf, flightPages, hotelPages, lookUpPrices } from "./lookup";

const FLIGHT = { kind: "flight" as const, place: "BLR>SIN", today: "2026-12-28" };
const flight = (over: object = {}) => ({ program: "united", title: "Air India", via: null, style: "economy", stops: 0, points: 22500,
  cash: null, currency: null, source_url: "https://www.example.com/r", evidence: "United MileagePlus 22,500 pts", ...over });

describe("pages", () => {
  const fetched = (url: string, data: string, type = "text") => ({ type: "web_fetch_tool_result", content: { type: "web_fetch_result", url, content: { title: "T", source: { type, data } } } });

  it("also files a page under the official address it gives itself", async () => {
    const pages: Pages = new Map();
    await collectPages([fetched("https://example.com/a/november", "---\ncanonical: https://www.example.com/a/january\n---\nText")], pages, async () => "");
    expect([...pages.keys()]).toEqual(["example.com/a/november", "example.com/a/january"]);
  });

  it("reads PDFs, and ignores failed fetches and PDFs it can't read", async () => {
    const pages: Pages = new Map();
    await collectPages([
      fetched("https://example.com/chart.pdf", Buffer.from("x").toString("base64"), "base64"),
      { type: "web_fetch_tool_result", content: { type: "web_fetch_tool_result_error", error_code: "url_not_accessible" } },
      { type: "text" }, fetched("javascript:alert(1)", "bad"),
    ], pages, async () => "Zone 1 45,000");
    expect([...pages]).toEqual([["example.com/chart.pdf", expect.objectContaining({ title: "T", text: "zone 1 45,000" })]]);
    await expect(collectPages([fetched("https://example.com/broken.pdf", "eA==", "base64")], pages, async () => { throw new Error("bad pdf"); })).resolves.toBeUndefined();
    expect(pages.size).toBe(1);
  });

  it("points at one page per route, using the main airport for big cities", () => {
    expect(flightPages("BLR", "LON")).toEqual([
      "https://travelwith.cc/routes/blr-lhr", "https://seats.aero/flights/BLR-LHR",
      "https://www.awardtool.com/award-flights/bangalore-blr-to-london-lhr", "https://captaintorch.in/guide/airlines/maharaja-club"]);
    expect(flightPages("SIN", "TYO").at(-1)).toMatch(/singapore-sin-to-tokyo-hnd$/);
    expect(flightPages("BLR", "coonoor")).toEqual([]);
    expect(hotelPages("Hong Kong", "2027-01-05")[0]).toBe("https://www.gondola.ai/deals/hong-kong/january-2027");
  });
});

describe("the look-up itself", () => {
  const usage = { input_tokens: 1000, output_tokens: 100 };
  const client = (...replies: object[]) => {
    const create = vi.fn();
    for (const r of replies) create.mockResolvedValueOnce({ usage, content: [], ...r });
    return { create, client: { messages: { create } } as unknown as Anthropic };
  };
  const opened = { type: "web_fetch_tool_result", content: { type: "web_fetch_result", url: "https://example.com/r", content: { title: "T", source: { type: "text", data: "Bengaluru (BLR) to Singapore (SIN): United MileagePlus 22,500 pts nonstop" } } } };
  const save = { type: "tool_use", name: "save_prices", input: { prices: [flight()] } };

  it("carries on after a pause, sending the paused turn back untouched", async () => {
    const paused = [opened];
    const c = client({ stop_reason: "pause_turn", content: paused }, { stop_reason: "tool_use", content: [save] });
    const r = await lookUpPrices(c.client, FLIGHT);
    expect(r.prices.map((p) => p.points)).toEqual([22500]);
    expect(c.create.mock.calls[1][0].messages.at(-1)).toEqual({ role: "assistant", content: paused });
    expect(r.costUsd).toBeCloseTo(2 * costOf("claude-haiku-5-5", usage), 8);
  });

  it.each([["refusal", /declined/], ["max_tokens", /cut off/], ["end_turn", /without giving/], ["tool_use", /without giving/]])
  ("fails out loud on %s instead of reporting no prices", async (stop_reason, why) => {
    await expect(lookUpPrices(client({ stop_reason }).client, FLIGHT)).rejects.toThrow(why);
  });

  it("gives up after several pauses, and still reports what it cost", async () => {
    const c = client(...Array.from({ length: 9 }, () => ({ stop_reason: "pause_turn" })));
    await expect(lookUpPrices(c.client, FLIGHT)).rejects.toMatchObject({ costUsd: expect.any(Number) });
    expect(c.create).toHaveBeenCalledTimes(6);
  });

  it("sends only public names: no balance, card or account detail", async () => {
    const c = client({ stop_reason: "tool_use", content: [save] });
    await lookUpPrices(c.client, FLIGHT);
    expect(JSON.stringify(c.create.mock.calls[0][0])).not.toMatch(/balance|magnus|infinia|premier|emeralde|@|last4|card number/i);
  });

  it("prices searches and the dearer tier for very long reads", () => {
    expect(costOf("claude-haiku-5-5", { input_tokens: 1e5, output_tokens: 1000, server_tool_use: { web_search_requests: 2 } })).toBeCloseTo(0.0305, 6);
    expect(costOf("claude-haiku-5-5", { input_tokens: 2e5 })).toBeCloseTo(0.1, 6);
    expect(() => costOf("mystery-model", {})).toThrow(/No price saved/);
  });
});
