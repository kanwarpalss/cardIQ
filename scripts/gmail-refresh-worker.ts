import { setTimeout as delay } from "node:timers/promises";
import { loadRewardsEnv } from "../src/lib/rewards/runtime";
import { gmailAdminClient, registerRefreshWorker } from "../src/lib/gmail/refresh-jobs";
import { refreshIfDue, refreshWorkerOwner } from "../src/lib/gmail/refresh-worker";

const POLL_MS = 15_000;

async function main() {
  if (process.argv.slice(2).some(arg => !["--run", "--once"].includes(arg))) throw new Error("Unknown Gmail worker option.");
  if (!process.argv.includes("--run")) throw new Error("Pass --run to start the Mini's Gmail worker.");
  loadRewardsEnv();
  const db = gmailAdminClient();
  const once = process.argv.includes("--once");
  let stopping = false;
  process.on("SIGINT", () => { stopping = true; });
  process.on("SIGTERM", () => { stopping = true; });

  let owner: string | null = null;
  do {
    try {
      if (!owner) {
        const configured = await refreshWorkerOwner(db);
        if (configured) {
          await registerRefreshWorker(db, configured);
          owner = configured;
          console.log("[gmail/refresh] Mini worker ready.");
        }
      }
      if (owner && !stopping) {
        const started = performance.now();
        const outcome = await refreshIfDue(db, owner);
        if (outcome !== "idle") console.log(`[gmail/refresh] ${outcome} in ${Math.round(performance.now() - started)} ms.`);
        if (outcome === "failed" && once) process.exitCode = 1;
      }
    } catch (error) {
      console.error("[gmail/refresh]", error instanceof Error ? error.message : "Worker check failed.");
      if (once) process.exitCode = 1;
    }
    if (!once && !stopping) await delay(owner ? POLL_MS : 60_000);
  } while (!once && !stopping);
}

main().catch(error => {
  console.error("[gmail/refresh]", error instanceof Error ? error.message : "Worker startup failed.");
  process.exitCode = 1;
});
