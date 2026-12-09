/** PM2 owns this small supervisor; the same reviewed CLI performs every update. */
import { spawn } from "node:child_process";
import { setTimeout } from "node:timers/promises";
import { runRewardsWorker } from "../src/lib/rewards/worker";

runRewardsWorker({
  run: () => new Promise<void>((resolve, reject) => {
    console.log("[rewards worker] Starting hourly check; a completed daily scan will be retained");
    const child = spawn(process.execPath, ["--import", "tsx", "scripts/rewards-sync.ts", ...process.argv.slice(2)],
      { stdio: "inherit", cwd: process.cwd(), env: process.env });
    child.once("error", reject);
    child.once("exit", (code, signal) => code === 0 ? resolve() : reject(new Error(`Rewards updater exited ${code ?? signal}`)));
  }),
  wait: async (ms) => { console.log(`[rewards worker] Next wake in ${Math.ceil(ms / 60000)} minutes`); await setTimeout(ms); },
  now: Date.now,
  reportError: (error) => console.error(`[rewards worker] Check failed; retrying next hour: ${(error as Error).message}`),
}).catch((error) => { console.error(`[rewards worker] Supervisor failed: ${(error as Error).message}`); process.exitCode = 1; });
