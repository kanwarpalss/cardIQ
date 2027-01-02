import { describe, expect, it } from "vitest";
import { passwordHints } from "./password-hints";
import { passwordCandidates } from "./passwords";

// Made-up card endings and people.
const hints = (product_key: string, owner: string | null = null) => passwordHints({ product_key, last4: "7301", owner });

describe("the password each bank describes", () => {
  it("Axis and HDFC take the name with either the birthday or the card's digits", () => {
    for (const key of ["axis_magnus_burgundy", "hdfc_infinia"]) {
      expect(hints(key)).toEqual([
        { rule: "First 4 letters of your name as printed on the card, in CAPITALS, then your birth day and month", example: "RAVI0507" },
        { rule: "The same 4 letters, then the card’s last 4 digits", example: "RAVI7301" },
      ]);
    }
  });
  it("ICICI and IndusInd want small letters, AU capitals, HSBC no letters at all", () => {
    for (const key of ["icici_emeralde_private_metal", "indusind"]) expect(hints(key), key).toEqual([{ rule: "First 4 letters of your name as printed on the card, in small letters, then your birth day and month", example: "ravi0507" }]);
    expect(hints("au")).toEqual([{ rule: "First 4 letters of your name as printed on the card, in CAPITALS, then your birth day and month", example: "RAVI0507" }]);
    expect(hints("hsbc_travelone")).toEqual([{ rule: "Your birth date as day, month and 2-digit year, then the card’s last 6 digits", example: "050780123456" }]);
  });
  it("says whose name and birthday on a family member's card", () => {
    expect(hints("axis_magnus_burgundy", "Papa")[0].rule).toBe("First 4 letters of Papa’s name as printed on the card, in CAPITALS, then their birth day and month");
    expect(hints("hsbc_travelone", "Asha")[0].rule).toMatch(/^Asha’s birth date/);
  });
  it("shows only examples the unlock script would try too, so the two can't drift", () => {
    for (const key of ["axis_magnus_burgundy", "hdfc_infinia", "icici_emeralde_private_metal", "hsbc_travelone", "indusind", "au"]) {
      const tried = passwordCandidates(key.split("_")[0], { name4: "Ravi", dob: "05071980", last4s: ["7301"], last6s: ["123456"] });
      expect(hints(key).map((h) => h.example).sort(), key).toEqual([...tried].sort());
    }
  });
  it("says nothing for a bank whose rule isn't known", () => expect(hints("amex_platinum_travel")).toEqual([]));
});
