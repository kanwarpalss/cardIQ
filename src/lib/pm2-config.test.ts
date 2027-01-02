import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const ecosystem = require("../../ecosystem.config.cjs") as {
  apps: Array<Record<string, unknown>>;
};

const app = (name: string) => ecosystem.apps.find((a) => a.name === name);

describe("Mac mini PM2 configuration", () => {
  it("has the web app and scheduled cardIQ workers", () => {
    expect(ecosystem.apps.map((a) => a.name).sort()).toEqual(["cardiq", "cardiq-controls", "cardiq-deals", "cardiq-gmail", "cardiq-prices", "cardiq-rewards", "cardiq-voucher-catalogue", "cardiq-watch"]);
  });

  it("runs a single Gmail worker without a cron restart in the middle of a refresh", () => {
    const gmail = app("cardiq-gmail")!;
    expect(gmail).toMatchObject({ script: "scripts/gmail-refresh-worker.ts", args: "--run", autorestart: true, instances: 1 });
    expect(gmail).not.toHaveProperty("cron_restart");
    expect(existsSync(join(String(gmail.cwd), String(gmail.script)))).toBe(true);
  });

  it("supervises hourly rewards without a cron restart that could interrupt a running scan", () => {
    const rewards = app("cardiq-rewards")!;
    expect(rewards).toMatchObject({ script: "scripts/rewards-worker.ts", args: "--apply --limit 2000",
      autorestart: true, instances: 1, env: { TZ: "Asia/Kolkata" } });
    expect(rewards).not.toHaveProperty("cron_restart");
    expect(existsSync(join(String(rewards.cwd), String(rewards.script)))).toBe(true);
  });

  it("runs Next directly instead of leaving npm or a shell as its process owner", () => {
    expect(app("cardiq")).toMatchObject({
      name: "cardiq",
      script: "node_modules/next/dist/bin/next",
      args: "start --port 3901",
      interpreter: "/opt/homebrew/bin/node",
      exec_mode: "fork",
      instances: 1,
      autorestart: true,
      env: { NODE_ENV: "production" },
    });

    expect(String(app("cardiq")!.script)).not.toMatch(/(?:^|\/)npm$/);
  });

  it("runs the charge watch daily and saves its report", () => {
    const watch = app("cardiq-watch")!;
    expect(watch).toMatchObject({ script: "scripts/charge-watch.ts", autorestart: false, cron_restart: "30 7 * * *" });
    // Without --write nobody would ever see a finding, or a failure.
    expect(String(watch.args).split(/\s+/)).toContain("--write");
    expect(existsSync(join(String(watch.cwd), String(watch.script)))).toBe(true);
  });

  it("runs the money controls daily, after the charge watch, and saves the report", () => {
    const controls = app("cardiq-controls")!;
    expect(controls).toMatchObject({ script: "scripts/controls-check.ts", interpreter_args: "--import tsx", autorestart: false, cron_restart: "45 7 * * *" });
    expect(String(controls.args).split(/\s+/)).toContain("--write");
    expect(existsSync(join(String(controls.cwd), String(controls.script)))).toBe(true);
  });

  it("checks points prices daily for real, so a failed month is retried the next day", () => {
    const prices = app("cardiq-prices")!;
    expect(prices).toMatchObject({ script: "scripts/refresh-prices.ts", autorestart: false, cron_restart: "30 9 * * *", interpreter_args: "--import tsx" });
    // Without --apply the script only lists what is due.
    expect(String(prices.args).split(/\s+/)).toContain("--apply");
    expect(existsSync(join(String(prices.cwd), String(prices.script)))).toBe(true);
  });

  it("runs a single daily voucher catalogue collector with snapshots enabled", () => {
    const worker = app("cardiq-voucher-catalogue")!;
    expect(worker).toMatchObject({ script: "scripts/refresh-voucher-catalogue.ts", args: "--write", autorestart: false,
      instances: 1, cron_restart: "20 3 * * *", interpreter_args: "--import tsx" });
    expect(existsSync(join(String(worker.cwd), String(worker.script)))).toBe(true);
  });

  it("runs the deal finder once a day for real, without relaunching it after it exits", () => {
    const deals = app("cardiq-deals")!;
    expect(deals).toMatchObject({
      script: "scripts/find-deals.ts",
      interpreter: "/opt/homebrew/bin/node",
      interpreter_args: "--import tsx",
      autorestart: false,
      cron_restart: "30 8 * * *",
    });
    // Without --apply the script is a dry run and the screen would go stale.
    expect(String(deals.args).split(/\s+/)).toContain("--apply");
    expect(existsSync(join(String(deals.cwd), String(deals.script)))).toBe(true);
  });
});
