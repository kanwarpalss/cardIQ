// KP, 2 Jan 2027: every alert can be hidden, and may come back at his next sign-in.
// So each alert in the app either has the Hide button or is listed here with a reason.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(process.cwd(), "src");
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) =>
  f.isDirectory() ? files(join(dir, f.name)) : f.name.endsWith(".tsx") ? [join(dir, f.name)] : []);

const REPLY = "a reply to something just pressed or typed: it must show every time, and goes when that is done again";
const WHOLE = "the whole screen failed, so this line is all there is to see";
/** How many alerts without a Hide button each file may have, and why. */
const ALLOWED: Record<string, [number, string]> = {
  "app/login/page.tsx": [1, REPLY],
  "components/HideAlert.tsx": [0, "draws the button itself"],
  "components/ReviewTab.tsx": [1, REPLY],
  "components/SupabaseDownNotice.tsx": [1, WHOLE],
  "components/OverviewTab.tsx": [1, WHOLE],
  "components/Statements.tsx": [1, REPLY],
  "components/StatementDayForm.tsx": [1, REPLY],
  "components/TransactionSpendDetails.tsx": [1, REPLY],
  "components/PortalBonusPanels.tsx": [1, REPLY],
  "components/RewardsWatch.tsx": [1, REPLY],
  "components/VouchersTab.tsx": [2, REPLY],
  "components/CardYearSpend.tsx": [1, REPLY],
  "components/SpendFilterPanel.tsx": [2, REPLY],
  "components/category/MerchantApplyReview.tsx": [1, REPLY],
  "components/category/CategoryManager.tsx": [1, REPLY],
  "components/category/CategoryPicker.tsx": [1, REPLY],
  "components/points/ui.tsx": [1, REPLY],
  "components/points/Deals.tsx": [2, REPLY],
  "components/points/MyPoints.tsx": [4, REPLY],
  "components/points/Certificates.tsx": [2, REPLY],
  "components/points/AccountSheet.tsx": [1, REPLY],
  "components/points/Unlock.tsx": [2, REPLY],
};

/** The element that opens at `at`, up to its own closing tag. */
function element(code: string, at: number, tag: string): string {
  let depth = 0;
  for (const m of code.slice(at).matchAll(new RegExp(`<${tag}\\b|</${tag}>`, "g"))) {
    depth += m[0].startsWith("</") ? -1 : 1;
    if (!depth) return code.slice(at, at + m.index);
  }
  return code.slice(at, at + 200);
}
/** Every alert in a file that has no Hide button of its own. */
function unhideable(code: string): string[] {
  const alerts = [...code.matchAll(/role=(?:"alert"|\{[^}]*"alert"[^}]*\})/g)].map((m) => {
    const at = code.lastIndexOf("<", m.index);
    return element(code, at, /^<([\w.]+)/.exec(code.slice(at))?.[1] ?? "div");
  });
  const warns = [...code.matchAll(/<Warn\b/g)].map((m) => element(code, m.index, "Warn"));
  return [...alerts.filter((a) => !a.includes("<HideButton")), ...warns.filter((w) => !/^<Warn\b[^>]*\bhide=/.test(w))];
}

describe("every standing alert can be hidden", () => {
  const found = files(SRC).map((path) => [path.slice(SRC.length + 1), unhideable(readFileSync(path, "utf8"))] as const);
  it("or is on the list above, with its reason", () => {
    const extra = found.filter(([path, alerts]) => alerts.length > (ALLOWED[path]?.[0] ?? 0)).map(([path, alerts]) => `${path}: ${alerts.length}`);
    expect(extra).toEqual([]);
  });
  it("and the list holds nothing that has gone", () => {
    for (const [path, [count]] of Object.entries(ALLOWED)) expect([path, found.find(([p]) => p === path)?.[1].length]).toEqual([path, count]);
  });
  it("notices an alert added without one", () => {
    expect(unhideable('<p role="alert">Bill missed</p>')).toHaveLength(1);
    expect(unhideable("<Warn action='x'>Old prices</Warn>")).toHaveLength(1);
    expect(unhideable('<Warn hide="prices">Old prices</Warn>')).toHaveLength(0);
    expect(unhideable('<p role="alert">Bill missed <HideButton ids={["a"]} /></p>')).toHaveLength(0);
    expect(unhideable('<div role="alert"><div>Sync failed</div><div><HideButton ids={["a"]} /></div></div>')).toHaveLength(0);
    // Someone else's button further down the file is not this alert's.
    expect(unhideable('<p role="alert">Bill missed</p><p>Other <HideButton ids={["b"]} /></p>')).toHaveLength(1);
    expect(unhideable('<div role={retry ? "alert" : "status"}>Half saved</div>')).toHaveLength(1);
  });
});
