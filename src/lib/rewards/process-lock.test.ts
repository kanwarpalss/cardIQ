import { expect, it } from "vitest";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { REWARDS_LOCKF, rewardsLockArgs } from "./process-lock";

it.skipIf(process.platform !== "darwin")("an old live lock refuses a second writer, then releases automatically on owner death", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cardiq-kernel-lock-")), path = join(dir, "runner.lock");
  const holder = spawn(REWARDS_LOCKF, rewardsLockArgs(path, fileURLToPath(new URL("./fixtures/lock-holder.mjs", import.meta.url)), []));
  const exited = new Promise<void>((resolve) => holder.once("exit", () => resolve()));
  let pid: number | undefined;
  try {
    pid = await new Promise<number>((resolve, reject) => {
      holder.once("error", reject);
      holder.stdout.once("data", (chunk) => { const m = /ready:(\d+)/.exec(String(chunk)); m ? resolve(Number(m[1])) : reject(new Error("Lock holder did not start")); });
    });
    const old = new Date(Date.now() - 3 * 3600000); await utimes(path, old, old);
    await expect(promisify(execFile)(REWARDS_LOCKF, ["-s", "-k", "-t", "0", path, "/usr/bin/true"])).rejects.toMatchObject({ code: 75 });
    process.kill(pid, "SIGTERM"); pid = undefined; await exited;
    await expect(promisify(execFile)(REWARDS_LOCKF, ["-s", "-k", "-t", "0", path, "/usr/bin/true"])).resolves.toBeDefined();
    await expect(promisify(execFile)(REWARDS_LOCKF, ["-s", "-k", "-t", "0", path, "/usr/bin/false"])).rejects.toMatchObject({ code: 1 });
  } finally {
    if (pid) { try { process.kill(pid, "SIGTERM"); } catch {} }
    await exited; await rm(dir, { recursive: true, force: true });
  }
});
