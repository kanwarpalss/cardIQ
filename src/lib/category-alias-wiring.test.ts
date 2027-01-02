import { readdirSync, readFileSync, statSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";

// A charge is named and filed in one place: fileMerchant() in merchant-file.ts,
// loaded with the user's rules and renames by loadMerchantFiler(). Eight copies
// of that logic had drifted: most dropped the subcategory, one ignored the
// user's rules, and any of them could bring a renamed category back (migration 025).
const root = join(__dirname, "..", "..");
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return n === "node_modules" ? [] : files(p);
    return /\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : [];
  });

const OWNERS = ["src/lib/categorize.ts", "src/lib/category-taxonomy.ts", "src/lib/merchant-clean.ts", "src/lib/merchant-file.ts"];
const sources = [...files(join(root, "src")), ...files(join(root, "scripts"))]
  .map((path) => ({ rel: path.slice(root.length + 1), text: readFileSync(path, "utf8") }));

// Turning a bank email into a charge, or filing a stored one again.
const SAVES_CHARGES = /parseTxnEmail(?:WithFallback)?\(|tryAllParsers\(/;
const WRITES_CHARGES = /from\("transactions"\)\s*\.(?:upsert|insert|update)\(/;

describe("every path that saves a charge names and files it the same way", () => {
  const savers = sources.filter(({ text }) => SAVES_CHARGES.test(text) && WRITES_CHARGES.test(text));

  it("finds the known paths", () => {
    expect(savers.length).toBeGreaterThanOrEqual(7);
  });

  it("each one uses loadMerchantFiler()", () => {
    expect(savers.filter(({ text }) => !text.includes("loadMerchantFiler(")).map(({ rel }) => rel)).toEqual([]);
  });

  it("nothing else reaches for the naming or category rules directly", () => {
    const direct = sources
      .filter(({ rel, text }) => !OWNERS.includes(rel) && /\b(?:categorize(?:Full)?|cleanMerchant|resolveTxnCategory)\(/.test(text))
      .map(({ rel }) => rel);
    expect(direct).toEqual([]);
  });
});
