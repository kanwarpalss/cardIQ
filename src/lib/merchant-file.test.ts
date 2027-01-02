import { describe, expect, it } from "vitest";
import { categorizeFull } from "./categorize";
import { cleanMerchant, earlierName, recleanName } from "./merchant-clean";
import { fileMerchant, findMerchantRule, isInstamartReceipt, merchantRules } from "./merchant-file";

const rule = (raw_name: string, normalized_name: string, category: string | null, subcategory: string | null = null) =>
  ({ raw_name, normalized_name, category, subcategory });
const file = (raw: string | null, rules: ReturnType<typeof rule>[] = [], saved?: string) => fileMerchant(raw, merchantRules(rules), {}, saved);

describe("what a shop is called", () => {
  it.each([
    // The last word belongs to the name.
    ["THE DOG", "The Dog"],
    ["BURGER KING", "Burger King"],
    ["THE OAK CLUB", "The Oak Club"],
    ["PAPER AND PIE", "Paper And Pie"],
    // The last word is a city, a code or a cut-off company ending.
    ["OAK TRAY FOODS BANGALORE", "Oak Tray Foods"],
    ["OAK TRAY FOODS PRIVATE LIMI", "Oak Tray Foods"],
    ["OAK TRAY FOODS PVT LTD MUMBAI", "Oak Tray Foods"],
    // Billed under a company's name.
    ["BUNDL TECHNOLOGIES P", "Swiggy"],
    ["ETERNAL LIMITED", "Zomato"],
    ["ANI TECHNOLOGIES", "Ola"],
    // One company, two businesses.
    ["SWIGGY INST", "Instamart"],
    ["PTM*SWIGGY_INST", "Instamart"],
    ["SWIGGY GROCERY", "Instamart"],
    ["SWIGGY", "Swiggy"],
    ["UBER *EATS", "Uber Eats"],
    ["UBER INDIA", "Uber"],
    ["BKG*Hotel a", "Booking.com"],
    ["PAY*DAILYOB", "DailyObjects"],
    ["LIFE INSURANCE CORPORA", "LIC"],
    // The gateway's half of "X*Y" says more than a bare web ending.
    ["TARGET*COM", "Target"],
    ["RAZ*OAKTRAY FOODS", "Oaktray Foods"],
    // Sentences a bank runs on after the name.
    ["A OAK TRAY FOODS Date Time: 01-01-2026 10:00", "Oak Tray Foods"],
    ["OAK TRAY FOODS without PIN/OTP as prescribed by RBI", "Oak Tray Foods"],
    // What comes before a company ending or punctuation is already whole.
    ["OAK CAMP PRIVATE", "Oak Camp"],
    ["OAK BIRD -", "Oak Bird"],
    ["APPLE AUTO PVT", "Apple Auto"],
    ["SUBWAY - CI", "Subway"],
    // A branch or city after a chain's name.
    ["NIKE PUNE CAMP", "Nike"],
    ["TARGET T-0099", "Target"],
    ["AMK WALMART", "Amk Walmart"],
    // A subscription's plan is after the star, not the shop.
    ["OPENAI *CHATGPT SUBSCR", "OpenAI"],
    ["Get Simpl Technologies", "Simpl"],
    ["SIMPLY SOUTH", "Simply South"],
    ["BATHINDA JUNCTION", "Bathinda Junction"],
    // A digit doesn't start a new word.
    ["33NORTH STUDIO", "33north Studio"],
  ])("%s is %s", (raw, name) => expect(cleanMerchant(raw)).toBe(name));

  it("leaves a name that is already clean alone", () => {
    for (const name of ["Instamart", "Heads Up for Tails", "Paper And Pie", "The Dog", "Oak Tray Foods", "iShop", "Uber Eats", "H&M"]) {
      expect(cleanMerchant(name)).toBe(name);
    }
  });

  it("corrects a saved name only where the shop is known", () => {
    expect(recleanName("Bundl Technologies")).toBe("Swiggy");
    expect(recleanName("Axis Bank Fees")).toBe("Axis Bank Fees"); // not "Axis Bank"
    expect(recleanName(null)).toBeNull();
  });
});

describe("where a shop is filed", () => {
  it.each([
    // Each of these once matched a keyword hidden inside a longer word.
    ["Licious", "Groceries", null],                 // "lic"
    ["Oak Tray Hospitality", "Uncategorized", null], // "hospital"
    ["Froyo Corner", "Uncategorized", null],        // "oyo"
    ["Fastboat Transfers", "Uncategorized", null],  // "boat"
    ["Cholamandal Arts", "Uncategorized", null],    // "ola"
    ["Kavi Books", "Uncategorized", null],          // "vi "
    ["Amk Walmart", "Dining", null],                // a canteen at Walmart, not the shop
    ["Walmart", "Shopping", null],
    // And the real ones still match.
    ["Ola", "Transport", "Cabs"],
    ["OYO Rooms", "Travel", "Hotels"],
    ["Manipal Hospital", "Healthcare", "Hospitals & Clinics"],
    ["Instamart", "Groceries", "Quick Commerce"],
    ["Swiggy", "Dining", "Food Delivery"],
    ["Uber Eats", "Dining", "Food Delivery"],
    ["Uber", "Transport", "Cabs"],
    ["Bangalore Pet Hospital", "Pets", "Vet & Grooming"],
    ["Cessna Lifeline", "Pets", "Vet & Grooming"],
    ["Indian Railways", "Transport", "Metro & Rail"],
    ["Booking.com", "Travel", "Hotels"],
    ["Orange Health", "Healthcare", "Diagnostics"],
    ["Fittr", "Sports & Fitness", "Gym & Fitness"],
    ["MyGate", "Home & Bills", null],
    ["The Rameshwaram Cafe", "Dining", null],
    ["Lotte Duty Free", "Shopping", null],
    ["Boltix Hardware", "Uncategorized", null],
    ["Foreign Travel Books", "Uncategorized", null],
  ])("%s → %s / %s", (name, category, subcategory) => expect(categorizeFull(name)).toEqual({ category, subcategory }));
});

describe("the user's own rules", () => {
  it("apply to the bank's text, the clean name and the name older versions showed", () => {
    const saved = [rule("oak tr", "Oak Tray", "Shopping", "Home")];
    expect(file("OAK TR", saved)).toEqual({ merchant: "Oak Tray", category: "Shopping", subcategory: "Home" });
    // Older versions showed "QUICK RIDE" as "QUICK", so that is what the rule is filed under.
    expect(earlierName("QUICK RIDE")).toBe("QUICK");
    expect(findMerchantRule("QUICK RIDE", merchantRules([rule("Quick", "Office cab", "Transport")]))?.normalized_name).toBe("Office cab");
  });

  it("keep the subcategory he chose", () => {
    expect(file("PAPER AND PIE", [rule("Paper And Pie", "Paper And Pie", "Dining", "Coffee")]).subcategory).toBe("Coffee");
  });

  it("beat the built-in ones, even with no subcategory", () => {
    expect(file("UBER INDIA", [rule("Uber", "Uber", "Travel")])).toEqual({ merchant: "Uber", category: "Travel", subcategory: null });
  });

  it("only rename when he left the category unpicked", () => {
    expect(file("ASSPL", [rule("Asspl", "Amazon", "Uncategorized")])).toEqual({ merchant: "Amazon", category: "Shopping", subcategory: "Marketplace" });
    expect(file("OAKTR", [rule("Oaktr", "Oak Tray", null)])).toEqual({ merchant: "Oak Tray", category: "Uncategorized", subcategory: null });
  });

  it("carry over to the same shop under another name only where the built-in rules are silent", () => {
    const saved = [rule("Oaktr", "Oak Tray", "Shopping", "Home"), rule("Flipkar", "Flipkart", "Financial", "Investments - Gold")];
    expect(file("OAK TRAY", saved)).toMatchObject({ category: "Shopping", subcategory: "Home" });
    expect(file("FLIPKART INTERNET", saved)).toMatchObject({ category: "Shopping", subcategory: "Marketplace" });
  });

  it("apply on top of a category he renamed", () => {
    const renamed = { "Dining/Food Delivery": { category: "Food", subcategory: "Takeaway" } };
    const filed = fileMerchant("SWIGGY", merchantRules([]), renamed as never);
    expect(filed.merchant).toBe("Swiggy");
  });

  it("read a charge with no bank text by the name it was saved under", () => {
    expect(file(null, [rule("Oaktr", "Oak Tray", "Shopping")], "Oaktr")).toMatchObject({ merchant: "Oak Tray", category: "Shopping" });
    expect(file(null, [], "Axis Bank Fees").merchant).toBe("Axis Bank Fees");
    expect(file(null)).toEqual({ merchant: null, category: "Uncategorized", subcategory: null });
  });
});

describe("an Instamart receipt", () => {
  const receipt = { merchant_name: "Instamart", txn_id: "t1", duplicate_of: null, review_status: "confirmed" };
  it("counts once it is confirmed on a charge", () => {
    expect(isInstamartReceipt(receipt)).toBe(true);
    expect(isInstamartReceipt({ ...receipt, merchant_name: "Swiggy Instamart" })).toBe(true);
  });
  it.each([{ review_status: "pending" }, { review_status: "rejected" }, { txn_id: null }, { duplicate_of: "o2" }, { merchant_name: "Oak Tray" }])(
    "doesn't count with %o", (change) => expect(isInstamartReceipt({ ...receipt, ...change })).toBe(false));
});
