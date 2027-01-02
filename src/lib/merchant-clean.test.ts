import { describe, expect, it } from "vitest";
import { categorizeFull } from "./categorize";
import { cleanMerchant } from "./merchant-clean";

describe("cleanMerchant: company names", () => {
  // Eternal Limited is the company behind Zomato. It was once named Zepto here,
  // which also filed restaurant bills under Groceries.
  it.each(["ETERNAL LIMITED", "Eternal Limited", "ETERNAL  LIMITED"])("%s is Zomato, filed under Dining", (raw) => {
    expect(cleanMerchant(raw)).toBe("Zomato");
    expect(categorizeFull(cleanMerchant(raw)).category).toBe("Dining");
  });

  it.each(["ZEPTO", "ZEPTONOW", "ZEPTO MARKE"])("%s is still Zepto, filed under Groceries", (raw) => {
    expect(cleanMerchant(raw)).toBe("Zepto");
    expect(categorizeFull(cleanMerchant(raw)).category).toBe("Groceries");
  });
});
