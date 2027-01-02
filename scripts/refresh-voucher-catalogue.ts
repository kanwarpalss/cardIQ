/** One collector on the Mac mini. With no flags, prints the saved counts without visiting shops. */
import { spawn } from "node:child_process";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkReport } from "../src/lib/check-report";
import { istDay } from "../src/lib/rewards/dates";
import { brandSearch, storefrontOf, storefronts, STOREFRONTS } from "../src/lib/voucher-finder/catalog";
import { catalogueCrawler, emptyRefresh, type RefreshState } from "../src/lib/voucher-finder/refresh";
import { ensureCatalogueBucket, loadCatalogue, saveCatalogue } from "../src/lib/voucher-finder/storage";
import { runCheck } from "./check-job";
import { ishopGuest } from "./ishop-guest";

const CHECK = "cardiq-voucher-catalogue";
const dir = join(homedir(), ".cardiq-voucher-catalogue");
const file = join(dir, "refresh.json");
const args = process.argv.slice(2);
const write = args.includes("--write");
const requestedStore = args.find(arg => arg.startsWith("--store="));
const storeOnly = storefrontOf(requestedStore?.slice("--store=".length) ?? null);
const requestedBrand = args.find(arg => arg.startsWith("--brand="));
const brandOnly = brandSearch(requestedBrand?.slice("--brand=".length) ?? "");
const lockEnv = "CARDIQ_VOUCHER_LOCK_HELD";
const FIRST_FILL = 250;

async function loadState(): Promise<RefreshState> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as RefreshState;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyRefresh();
    throw error;
  }
}

async function run() {
  if (requestedStore && (!storeOnly || !write)) {
    throw new Error("Use --write --store=<storefront> to refresh one storefront. Add --list-only to skip product details.");
  }
  if (requestedBrand && (brandOnly.length < 2 || !storeOnly || args.includes("--list-only") || args.includes("--seed"))) {
    throw new Error("Use --write --store=<storefront> --brand=<brand> to recheck a few matching product pages.");
  }
  if (write && process.env[lockEnv] !== "1") {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const child = spawn("/usr/bin/lockf", ["-s", "-k", "-t", "0", join(dir, "runner.lock"), process.execPath,
      "--import", "tsx", fileURLToPath(import.meta.url), ...args], { stdio: "inherit", env: { ...process.env, [lockEnv]: "1" } });
    child.once("error", error => { console.error(error.message); process.exitCode = 1; });
    child.once("exit", code => {
      if (code === 75) console.log("The voucher catalogue collector is already running.");
      else process.exitCode = code ?? 1;
    });
    return;
  }

  return runCheck(CHECK, async (sb, previousGood) => {
    if (write) await ensureCatalogueBucket(sb);
    const catalogue = await loadCatalogue(sb);
    let hits = 0;
    if (write) {
      const state = await loadState();
      const firstFill = !brandOnly && !args.includes("--list-only") && (!state.seeded || args.includes("--seed"));
      const guest = ishopGuest();
      const crawler = catalogueCrawler(state, guest.fetchPage, firstFill ? 8_000 : 5_000);
      const checkpoint = async () => {
        await saveCatalogue(sb, catalogue);
        await writeFile(`${file}.tmp`, JSON.stringify(state), { mode: 0o600 });
        await rename(`${file}.tmp`, file);
      };
      try {
        for (const store of storeOnly ? [storeOnly] : storefronts) {
          const prior = catalogue.stores[store];
          const previousAttempt = Date.parse(prior?.attemptedAt ?? "");
          const due = !Number.isFinite(previousAttempt) || istDay(new Date(previousAttempt)) !== istDay(new Date());
          if (due || (storeOnly && !brandOnly)) {
            const result = await crawler.refreshStore(store, prior);
            catalogue.stores[store] = result;
            console.log(`${STOREFRONTS[store].name}: ${result.rows.length} listings${result.error ? ` · ${result.error}` : ""}`);
          }
        }
        await checkpoint();
        if (!args.includes("--list-only")) {
          if (firstFill) {
            state.seeded = true;
            await checkpoint();
            console.log(`Initial detail collection: up to ${FIRST_FILL} product requests per storefront, spaced at least eight seconds apart on each host.`);
          }
          await crawler.refreshDetails(catalogue, brandOnly ? 4 : firstFill ? FIRST_FILL : 10, checkpoint, storeOnly, brandOnly);
        }
      } finally {
        await guest.close();
      }
      hits = crawler.hits();
    }
    for (const store of storefronts) {
      const found = catalogue.stores[store];
      const details = found?.rows.filter(row => row.details?.checkedAt).length ?? 0;
      const offers = found?.rows.filter(row => row.details?.offers?.length || row.details?.offer).length ?? 0;
      console.log(`${STOREFRONTS[store].name}: ${found?.rows.length ?? 0} listings, ${offers} with offers, ${details} product pages checked${found?.error ? ` (${found.error})` : ""}`);
    }
    const failed = write ? (storeOnly ? [storeOnly] : storefronts).filter(store => catalogue.stores[store]?.error)
      .map(store => `${STOREFRONTS[store].name}: ${catalogue.stores[store]?.error}`) : [];
    const count = storefronts.reduce((n, store) => n + (catalogue.stores[store]?.rows.length ?? 0), 0);
    // Report items land on KP's "needs your yes" list, and plain counts need no answer.
    return checkReport(CHECK, failed, `${count} saved listings · ${hits} storefront requests`, [], previousGood, new Date());
  });
}

void run().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
