import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Runs a daily check for real, against a database that isn't there, and returns what it left behind. */
async function run(script: string, check: string, env: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "check-job-")), file = join(dir, `${check}.json`);
  writeFileSync(file, JSON.stringify({ check, last_good: "2026-12-30T02:00:00.000Z" }));
  const child = spawn(process.execPath, ["--import", "tsx", script, "--write"], { stdio: "ignore", env: { ...process.env, CHECK_REPORTS_DIR: dir, ...env } });
  const exit = await new Promise((done) => child.on("exit", done));
  return { exit, report: JSON.parse(readFileSync(file, "utf8")), mode: statSync(file).mode & 0o777 };
}

// A check that goes quiet is how the missing-charge watch stayed broken for eight weeks.
describe("a daily check that can't run", () => {
  it.each([["scripts/charge-watch.ts", "cardiq-charge-watch"], ["scripts/controls-check.ts", "cardiq-controls"]])("%s still says so, and keeps the day it last worked", async (script, check) => {
    const { exit, report, mode } = await run(script, check, { NEXT_PUBLIC_SUPABASE_URL: "", SUPABASE_SERVICE_ROLE_KEY: "" });
    expect(exit).toBe(1);
    expect(report).toMatchObject({ check, ok: false, items: [], last_good: "2026-12-30T02:00:00.000Z", summary: "Did not run: the database settings are missing from .env.local" });
    expect(mode).toBe(0o600);
  }, 30000);

  it("stops and says so when the database never answers", async () => {
    const silent = createServer(() => {});
    await new Promise<void>((ready) => silent.listen(0, "127.0.0.1", ready));
    const { port } = silent.address() as { port: number };
    const { exit, report } = await run("scripts/controls-check.ts", "cardiq-controls", { NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${port}`, SUPABASE_SERVICE_ROLE_KEY: "made-up", CHECK_RUN_MS: "1000" });
    silent.close();
    expect(exit).toBe(1);
    expect(report).toMatchObject({ ok: false, last_good: "2026-12-30T02:00:00.000Z", summary: "Did not run: still running after 1 seconds, so it was stopped" });
  }, 30000);
});
