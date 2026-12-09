import { mkdir, open } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";

export const REWARDS_LOCKF = "/usr/bin/lockf";
export const rewardsLockArgs = (path: string, script: string, args: string[]) =>
  ["-s", "-k", "-t", "0", path, process.execPath, "--import", "tsx", script, ...args];

/** macOS kernel lock: an alive owner never loses it merely because a scan is slow. */
export async function runWithRewardsLock(script: string, args: string[]): Promise<number> {
  if (process.platform !== "darwin") throw new Error("The rewards updater requires the Mac mini's macOS process lock");
  const dir = join(tmpdir(), "cardiq-rewards-locks");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, "runner.lock");
  const file = await open(path, "a", 0o600); await file.close();
  return new Promise((resolve, reject) => {
    const child = spawn(REWARDS_LOCKF, rewardsLockArgs(path, script, args), { stdio: "inherit",
      env: { ...process.env, CARDIQ_REWARDS_LOCK_HELD: "1" } });
    child.once("error", reject);
    child.once("exit", (code) => resolve(code ?? 1));
  });
}
