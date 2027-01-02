import { describe, expect, it } from "vitest";
import { loadMerchantFiler, nameInstamartCharges } from "./merchant-filer";

type Result = { data: unknown; error: { code?: string; message: string } | null };

/** Just enough of the database: merchant rules to read, charges to update. */
function database(options: { rules?: Result; noSubcategory?: boolean; failUpdate?: boolean } = {}) {
  const updates: { values: Record<string, unknown>; ids: string[]; skipsManual: boolean }[] = [];
  const client = {
    from(table: string) {
      if (table === "user_category_taxonomy") {
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) };
      }
      if (table === "merchant_mappings") {
        return {
          select: (columns: string) => ({
            eq: async (): Promise<Result> => options.noSubcategory && columns.includes("subcategory")
              ? { data: null, error: { code: "42703", message: "column merchant_mappings.subcategory does not exist" } }
              : options.rules ?? { data: [], error: null },
          }),
        };
      }
      return {
        update(values: Record<string, unknown>) {
          const call = { values, ids: [] as string[], skipsManual: false };
          updates.push(call);
          const query = {
            eq: () => query,
            in: (_: string, ids: string[]) => { call.ids = ids; return query; },
            not: (column: string, op: string, value: unknown) => { call.skipsManual = column === "category_manual" && op === "is" && value === true; return query; },
            then: (done: (r: { error: { message: string } | null }) => unknown) => done({ error: options.failUpdate ? { message: "no connection" } : null }),
          };
          return query;
        },
      };
    },
  };
  return { client: client as never, updates };
}

describe("loadMerchantFiler", () => {
  it("names and files a charge with the user's rules, ready to save", async () => {
    const { client } = database({ rules: { data: [{ raw_name: "Oaktr", normalized_name: "Oak Tray", category: "Shopping", subcategory: "Home" }], error: null } });
    const file = await loadMerchantFiler(client, "u");
    expect(file("OAKTR")).toEqual({ merchant: "Oak Tray", category: "Shopping", subcategory: "Home" });
    expect(file.hasRule("OAKTR")).toBe(true);
    expect(file.hasRule("SWIGGY")).toBe(false);
  });

  it("stops when the rules can't be read, rather than filing as if there were none", async () => {
    const { client } = database({ rules: { data: null, error: { message: "no connection" } } });
    await expect(loadMerchantFiler(client, "u")).rejects.toThrow("Couldn't read your merchant rules: no connection");
  });

  it("leaves the subcategory out of the row where the database has no such column", async () => {
    const { client } = database({ noSubcategory: true });
    expect((await loadMerchantFiler(client, "u"))("SWIGGY")).toEqual({ merchant: "Swiggy", category: "Dining" });
  });
});

describe("nameInstamartCharges", () => {
  const receipt = (txn_id: string, more = {}) => ({ merchant_name: "Instamart", txn_id, duplicate_of: null, review_status: "confirmed", ...more });

  it("renames Swiggy charges with a confirmed Instamart receipt and keeps hand-picked categories", async () => {
    const { client, updates } = database();
    const charges = [{ id: "a", merchant: "Swiggy" }, { id: "b", merchant: "Instamart" }, { id: "c", merchant: "Swiggy" }, { id: "d", merchant: "1% Swiggy Reversal" }];
    const named = await nameInstamartCharges(client, "u", [receipt("a"), receipt("b"), receipt("c", { review_status: "pending" }), receipt("d")], charges);
    expect(named).toBe(1);
    expect(updates).toEqual([
      { values: { category: "Groceries", subcategory: "Quick Commerce" }, ids: ["a"], skipsManual: true },
      { values: { merchant: "Instamart" }, ids: ["a"], skipsManual: false },
    ]);
  });

  it("asks the database nothing when there is nothing to rename", async () => {
    const { client, updates } = database({ rules: { data: null, error: { message: "should not be read" } } });
    expect(await nameInstamartCharges(client, "u", [receipt("b")], [{ id: "b", merchant: "Instamart" }])).toBe(0);
    expect(updates).toEqual([]);
  });

  it("says so when the change can't be saved", async () => {
    const { client } = database({ failUpdate: true });
    await expect(nameInstamartCharges(client, "u", [receipt("a")], [{ id: "a", merchant: "Swiggy" }])).rejects.toThrow("no connection");
  });
});
