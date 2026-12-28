import { describe, expect, it } from "vitest";
import { lastsUntil, MEMBER_RULES } from "./member-rules";
import { PROGRAMS, type ProgramKey } from "./programs";

const ALL = Object.keys(PROGRAMS) as ProgramKey[];

describe("every programme's rules", () => {
  it.each(ALL)("%s says when points expire and whether two people can share", (program) => {
    const r = MEMBER_RULES[program];
    expect(r.expiry.short.length).toBeGreaterThan(4);
    expect(r.expiry.short.length).toBeLessThanOrEqual(60); // sits under a date in a table
    for (const text of [r.expiry.text, r.shareText, ...(r.bookText ? [r.bookText] : [])]) expect(text).toMatch(/^[A-Z£€₹].*\.$/);
    for (const s of r.sources) expect(s.url).toMatch(/^https:\/\//);
  });

  it("only counts on sharing that is free, confirmed and needs no family scheme set up abroad", () => {
    expect(ALL.filter((p) => MEMBER_RULES[p].share).sort()).toEqual(["aeroplan", "hilton", "marriott", "qantas", "radisson", "united"]);
    expect(MEMBER_RULES.marriott.share).toEqual({ how: "transfer", min: 1000, caps: [{ who: "sender", points: 100000, per: "year" }, { who: "receiver", points: 500000, per: "year" }] });
  });

  it("only moves a date by itself where one day resets the whole balance", () => {
    expect(ALL.filter((p) => MEMBER_RULES[p].expiry.clock).sort()).toEqual(["accor", "aeroplan", "club_itc", "hilton"]);
    // A higher Hilton balance can be another member's points, which don't count.
    expect(MEMBER_RULES.hilton.expiry.proof).toBeUndefined();
    // Fixed-term batches and flight-only rules must never be extended by a guess.
    for (const p of ["krisflyer", "jal", "air_india", "etihad"] as const) expect(MEMBER_RULES[p].expiry.clock).toBeUndefined();
  });
});

describe("the last day points stay valid", () => {
  it.each([
    [{ days: 365 }, "2026-05-10", "2027-05-10"],
    [{ days: 365 }, "2027-05-10", "2028-05-09"], // 2028 is a leap year, so 365 days fall a day short of a year
    [{ months: 24 }, "2026-05-10", "2028-05-10"],
    [{ months: 24 }, "2028-02-29", "2030-02-28"],
    [{ months: 24 }, "2026-02-28", "2028-02-28"],
    [{ months: 24 }, "2026-12-31", "2028-12-31"],
    [{ months: 36 }, "2026-01-31", "2029-01-31"],
    [{ months: 1 }, "2027-01-31", "2027-02-28"],
    [{ months: 1 }, "2026-12-31", "2027-01-31"],
  ])("%j after %s is %s", (clock, day, on) => expect(lastsUntil(clock, day)).toBe(on));
  it.each(["", "2026-02-30", "soon", "2026-13-01"])("refuses %j", (day) => expect(lastsUntil({ months: 24 }, day)).toBeNull());
});
