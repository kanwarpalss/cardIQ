/**
 * dining-read-page.ts — show what cardIQ reads from one dining page. Read-only:
 * writes nothing, and fetches only when given an address.
 *
 *   npx tsx scripts/dining-read-page.ts district <saved.html | https://www.district.in/dining/bangalore/...>
 *   npx tsx scripts/dining-read-page.ts swiggy   <saved.html | https://www.swiggy.com/restaurants/.../dineout>
 *   npx tsx scripts/dining-read-page.ts eazydiner <saved listing page | https://www.eazydiner.com/bengaluru/restaurants?page=1>
 *
 * Use it when a reader stops finding offers: save the page, run this, fix the reader.
 */
import { readFile } from "node:fs/promises";
import { diningFetchWithBackoff } from "../src/lib/dining/http";
import { parseDistrictPage } from "../src/lib/dining/pages/district";
import { parseEazyDinerList } from "../src/lib/dining/pages/eazydiner";
import { parseSwiggyPage } from "../src/lib/dining/pages/swiggy";
import { isPlatform } from "../src/lib/dining/types";

async function main() {
  const [platform, source] = process.argv.slice(2);
  if (!isPlatform(platform) || !source) {
    console.error("Usage: npx tsx scripts/dining-read-page.ts <district|swiggy|eazydiner> <file or https address>");
    process.exit(2);
  }
  let html: string;
  if (/^https:\/\//.test(source)) {
    const res = await diningFetchWithBackoff(source, { headers: { Accept: "text/html" } });
    if (res.kind !== "ok") {
      console.error(`Could not read the page: ${res.kind}${"status" in res ? ` ${res.status}` : ""}`);
      process.exit(1);
    }
    html = res.body;
  } else {
    html = await readFile(source, "utf8");
  }
  if (platform === "eazydiner") {
    const list = parseEazyDinerList(html);
    console.log(`page ${list.page} of ${list.lastPage ?? "?"} · ${list.restaurants.length} restaurants`);
    console.log(JSON.stringify(list.restaurants.slice(0, 3), null, 2));
    return;
  }
  const result = platform === "district" ? parseDistrictPage(html) : parseSwiggyPage(html);
  console.log(JSON.stringify(result, null, 2));
}

void main();
