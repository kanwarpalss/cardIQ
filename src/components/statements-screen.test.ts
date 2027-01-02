// What KP reads on Cards → Statements and on Home's line. Every amount is made up.
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ hidden: new Set<string>() }));
vi.mock("@/lib/hidden-alerts", () => ({ useHiddenAlerts: () => store.hidden, hideAlerts: vi.fn(), showAlerts: vi.fn(), REWARDS_ALERTS: "rewards-alerts" }));

import type { CheckedStatement, LookItem } from "@/lib/statements/desk";
import { Alert } from "./HideAlert";
import { askDesk, LookLineView } from "./LookLine";
import { Warn } from "./points/ui";
import { BankRow, Checked, checkProblem, outcomeText, WorthALook } from "./Statements";

const words = (el: ReactElement) => renderToStaticMarkup(el).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
const item = (key: string, rank: 1 | 2 | 3 = 1): LookItem => ({ key, rank, topic: "Bill", text: `About ${key}.` });
beforeEach(() => { store.hidden = new Set(); });

describe("what one press of Check says", () => {
  const o = { opened: 2, unread: 0, locked: 0, damaged: 0, left: 0, added: 0, billed: 0 };
  it.each([
    [{}, "Opened 2. Nothing was missing."],
    [{ added: 1 }, "Opened 2 and added 1 that was missing."],
    [{ added: 3, billed: 1 }, "Opened 2 and added 3 that were missing, and noted what the bank billed for 1 charge."],
    [{ locked: 1 }, "Opened 2. Nothing was missing. 1 stayed locked and needs a different password."],
    [{ damaged: 1, left: 2 }, "Opened 2. Nothing was missing. 1 couldn’t be opened: the file looks damaged. 2 more to go: press Check again."],
    // One cardIQ couldn't read must never be called "nothing missing".
    [{ opened: 1, unread: 1 }, "Opened 1. 1 couldn’t be read, so nothing from it was used."],
  ])("%j", (change, text) => expect(outcomeText({ ...o, ...change })).toBe(text));
});

describe("worth a look", () => {
  const show = (look: LookItem[], problem: Parameters<typeof WorthALook>[0]["problem"] = null) => words(createElement(WorthALook, { look, problem }));
  it("shows three, each with Hide, and folds the rest and the small things", () => {
    const text = show([item("a"), item("b"), item("c"), item("d", 2), item("e", 3)]);
    expect(text).toMatch(/^Worth a look 4 Hide all Bill About a\. Hide Bill About b\. Hide Bill About c\. Hide Show 1 more 1 small thing, fine unless/);
    expect(text).not.toContain("About d.");
  });
  it("drops a hidden one, says so and offers it back", () => {
    store.hidden = new Set(["a"]);
    expect(show([item("a"), item("b")])).toBe("Worth a look 1 Hide all Bill About b. Hide 1 hidden until you next sign in. Show");
    store.hidden = new Set(["a", "b"]);
    expect(show([item("a"), item("b")])).toBe("2 hidden until you next sign in. Show");
  });
  it("says all is well only when there is nothing hidden and the check ran", () => {
    expect(show([])).toBe("Nothing looks wrong on your bills, refunds or points.");
    expect(show([], { id: "controls-never", text: "Not run yet." })).toBe("Not run yet. Hide");
    store.hidden = new Set(["controls-never"]);
    expect(show([], { id: "controls-never", text: "Not run yet." })).toBe("");
  });
  it("owns up to a check that is late, partial or never ran", () => {
    const now = Date.parse("2027-01-02T06:00:00Z");
    expect(checkProblem({ ran_at: "2027-01-02T02:15:00Z", ran_ok: true }, now)).toBeNull();
    expect(checkProblem({ ran_at: "2027-01-01T02:15:00Z", ran_ok: true }, now)).toBeNull();
    expect(checkProblem({ ran_at: "2026-12-30T20:15:00Z", ran_ok: true }, now)?.text).toContain("last ran on 31 Dec 2026");
    expect(checkProblem({ ran_at: "2027-01-02T02:15:00Z", ran_ok: false }, now)?.text).toContain("couldn’t look everywhere");
    expect(checkProblem({ ran_at: null, ran_ok: false }, now)?.text).toContain("hasn’t run yet");
  });
});

describe("a bank waiting for its password", () => {
  const bank = { family: "hdfc", bank: "HDFC", cards: "Infinia ••02", count: 2, months: "Nov and Dec", hints: [{ rule: "First rule", example: "RAVI0507" }, { rule: "Second rule", example: "RAVI4321" }] };
  const row = (job?: Parameters<typeof BankRow>[0]["job"]) => renderToStaticMarkup(createElement(BankRow, { bank, job, onCheck: () => {} }));
  const text = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  it("names the cards and the usual password, and keeps the other rule until the first fails", () => {
    expect(text(row())).toBe("HDFC Infinia ••02 2 statements, Nov and Dec First rule. Like RAVI0507 Check");
    expect(text(row({ state: "failed", text: "That password didn’t open any HDFC statement." }))).toContain("Or: Second rule. Like RAVI4321 That password didn’t open");
  });
  it("is a password box the browser isn't asked to remember", () => {
    expect(row()).toMatch(/<input type="password" autoComplete="off"[^>]*aria-label="Password for HDFC statements"/i);
  });
  it("on a phone folds every bank but the first, and opens once it has something to say", () => {
    const folded = (job?: Parameters<typeof BankRow>[0]["job"]) => renderToStaticMarkup(createElement(BankRow, { bank, job, first: false, onCheck: () => {} })).includes("stm-folded");
    expect([folded(), folded({ state: "queued" }), row().includes("stm-folded")]).toEqual([true, false, false]);
  });
  it("can't be pressed empty, twice or while it waits its turn", () => {
    expect(row()).toMatch(/<button[^>]*disabled=""[^>]*>Check/);
    expect(text(row({ state: "queued" }))).toContain("Next in line");
    expect(row({ state: "checking" })).toMatch(/<button[^>]*disabled=""[^>]*>Checking…/);
  });
});

describe("checked statements", () => {
  const one = (o: Partial<CheckedStatement>): CheckedStatement => ({ key: "k", family: "icici", bank: "ICICI", cards: "EPM ••08", received_on: "2026-12-18", result: "balanced", total_due: 15000.5, lines: 12, no_alert: 0, changes: [], ...o });
  const show = (o: Partial<CheckedStatement>) => words(createElement(Checked, { list: [one(o)], onAgain: () => {} }));
  it("say what was added, line by line", () => {
    expect(show({ changes: [{ id: "1", on: "2026-12-02", merchant: "Toy Shop", amount: 250, kind: "refund" }, { id: "2", on: "2026-12-18", merchant: "ICICI Bank Fees", amount: 118.5, kind: "fee" }] }))
      .toBe("Checked ICICI EPM ••08 18 Dec 2026 2 added Bill ₹15,000.50, 12 lines, adds up to the bank’s own total. Added from this statement 2 Dec 2026 Toy Shop Refund +₹250 18 Dec 2026 ICICI Bank Fees Bank fees ₹118.50");
  });
  it("never call an unread one fine", () => {
    const text = show({ result: "didnt_balance", lines: 0 });
    expect(text).toContain("Couldn’t be read");
    expect(text).toContain("nothing from it was used");
    expect(text).not.toMatch(/Nothing missing|adds up to the bank/);
  });
  it("leave out a bill of nothing", () => expect(show({ result: "no_activity", total_due: 0, lines: 0 })).toBe("Checked ICICI EPM ••08 18 Dec 2026 No charges The bank lists no charges or payments on this one."));
  it("fold all but the latest six", () => {
    const list = Array.from({ length: 8 }, (_, i) => one({ key: `k${i}` }));
    expect(words(createElement(Checked, { list, onAgain: () => {} }))).toContain("Show 2 older");
  });
});

describe("Home's line", () => {
  const line = (look: LookItem[], to_check: number | null) => words(createElement(LookLineView, { desk: { look, to_check }, hidden: store.hidden, onOpen: () => {} }));
  it("shows the most urgent thing and counts the rest", () => {
    expect(line([item("a"), item("b"), item("c", 3)], 12)).toBe("Worth a look About a. 1 more and 12 statements to check → Hide");
    expect(line([item("a")], 0)).toBe("Worth a look About a. Open Statements → Hide");
    expect(line([], 1)).toBe("1 statement to check Open Statements → Hide");
  });
  it("isn't there when nothing needs him", () => {
    expect(line([], 0)).toBe("");
    expect(line([item("c", 3)], null)).toBe("");
  });
  it("hidden on Home leaves a new finding free to show", () => {
    store.hidden = new Set(["home:a", "home:statements-waiting"]);
    expect(line([item("a")], 12)).toBe("");
    expect(line([item("new"), item("a")], 12)).toBe("Worth a look About new. Open Statements → Hide");
  });
  it("leaves out what was hidden on Statements", () => {
    store.hidden = new Set(["a"]);
    expect(line([item("a"), item("b")], 0)).toBe("Worth a look About b. Open Statements → Hide");
  });
});

describe("when the desk can't answer", () => {
  const reply = (o: object) => vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, redirected: false, json: async () => ({}), ...o })));
  const said = () => askDesk().then(() => "fine", (e: Error) => e.message);
  it("says which trouble it is", async () => {
    reply({ redirected: true, json: async () => { throw new Error("a web page, not data"); } });
    expect(await said()).toBe("You’ve been signed out. Reload the page to sign in.");
    reply({ ok: false, status: 422, json: async () => ({ error: "That password didn’t open the Axis statement." }) });
    expect(await said()).toBe("That password didn’t open the Axis statement.");
    reply({ ok: false, status: 504, json: async () => { throw new Error("no body"); } });
    expect(await said()).toBe("That took too long. It’s safe to try again.");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    expect(await said()).toBe("Couldn’t reach cardIQ. Check your connection.");
    vi.unstubAllGlobals();
  });
});

describe("a hidden alert elsewhere", () => {
  const load = () => words(createElement(Alert, { id: "orders-load", what: "orders", quiet: "Your orders aren’t loaded." } as Parameters<typeof Alert>[0], "Couldn’t load orders."));
  it("goes, but never leaves a blank that looks like 'none'", () => {
    expect(load()).toBe("Couldn’t load orders. Hide");
    store.hidden = new Set(["orders-load"]);
    expect(load()).toBe("Your orders aren’t loaded.");
  });
  it("only hides the kind named, and a reply can't be hidden", () => {
    const warn = (hide?: string) => words(createElement(Warn, { hide } as Parameters<typeof Warn>[0], "Old prices."));
    store.hidden = new Set(["points-prices"]);
    expect([warn("points-prices"), warn("deals-health"), warn()]).toEqual(["", "Old prices. Hide", "Old prices."]);
  });
});
