import { describe, expect, it } from "vitest";
import { handCheckedRule } from "./rules";

describe("programmes whose site refuses automated reading", () => {
  const on = (day: string) => new Date(`${day}T00:00:00Z`);

  it("counts JAL's hand-checked rule as fine while it is fresh", () => {
    expect(handCheckedRule("jal", on("2027-01-05"))).toMatchObject({ ok: true, message: expect.stringContaining("read by hand on 2026-12-28") });
    expect(handCheckedRule("jal", on("2027-06-26"))?.ok).toBe(true);
  });

  it("turns into a problem again after 180 days, so an old reading can't pass as current", () => {
    expect(handCheckedRule("jal", on("2027-06-27"))).toMatchObject({ ok: false, message: expect.stringContaining("need another look") });
  });

  it("never excuses a programme that isn't listed", () => {
    expect(handCheckedRule("krisflyer", on("2027-01-05"))).toBeNull();
    expect(handCheckedRule(null, on("2027-01-05"))).toBeNull();
  });
});
