import { describe, expect, it } from "vitest";
import type { LoyaltyRow } from "../perks";
import { workedOutExpiry } from "./activity";
import { buildRewardAlerts, planLoyaltyFields } from "./plan";
import { readRewardEmail } from "./readers";
import { emptyRewardsState, type RewardReading } from "./types";

// Made-up balances, days and member numbers.
const read = (program: string, as_of: string, balance: number | null, extra: Partial<RewardReading> = {}): RewardReading =>
  ({ program, balance, as_of, source: { id: `${program}-${as_of}`, title: "Account update", at: `${as_of}T06:00:00Z`, url: "https://mail.google.com/x" }, ...extra });
const row = (program_name: string, extra: Partial<LoyaltyRow> = {}): LoyaltyRow => ({ id: "l1", program_name, program_type: "hotel", member_id: null, tier: null, tier_expires_on: null,
  points_balance: 5000, points_expire_on: null, linked_card: null, notes: null, updated_at: "2026-01-01T00:00:00Z", source: "parsed", ...extra });

describe("a date worked out from the emails", () => {
  it("counts from the last email before the balance changed, so it is never too late", () => {
    const history = [read("club_itc", "2026-06-30", 8000), read("club_itc", "2026-08-31", 8000), read("club_itc", "2026-09-30", 3000), read("club_itc", "2026-11-30", 3000)];
    expect(workedOutExpiry("club_itc", history)).toEqual({ on: "2028-08-31", seen: "2026-09-30" });
    expect(workedOutExpiry("club_itc", [...history].reverse())).toEqual({ on: "2028-08-31", seen: "2026-09-30" }); // any order
  });
  it("Accor: only points going in count, and spending doesn't", () => {
    expect(workedOutExpiry("accor", [read("accor", "2026-03-01", 9000), read("accor", "2026-04-01", 5000)])).toBeNull();
    expect(workedOutExpiry("accor", [read("accor", "2026-03-01", 9000), read("accor", "2026-04-01", 5000), read("accor", "2026-06-01", 6200)])).toEqual({ on: "2027-04-01", seen: "2026-06-01" });
  });
  it("a cancelled booking giving points back isn't new points", () => {
    expect(workedOutExpiry("accor", [read("accor", "2026-03-01", 9000), read("accor", "2026-04-01", 5000), read("accor", "2026-06-01", 9000)])).toBeNull();
  });
  it("a balance that drops to nothing may have expired, so it proves nothing", () => {
    expect(workedOutExpiry("club_itc", [read("club_itc", "2026-03-01", 9000), read("club_itc", "2026-04-01", 0)])).toBeNull();
  });
  it("one email, no change, or another programme's emails prove nothing", () => {
    expect(workedOutExpiry("club_itc", [])).toBeNull();
    expect(workedOutExpiry("club_itc", [read("club_itc", "2026-03-01", 9000)])).toBeNull();
    expect(workedOutExpiry("club_itc", [read("club_itc", "2026-03-01", 9000), read("club_itc", "2026-04-01", 9000)])).toBeNull();
    expect(workedOutExpiry("club_itc", [read("club_itc", "2026-03-01", 9000), read("accor", "2026-04-01", 100)])).toBeNull();
    expect(workedOutExpiry("constructor", [])).toBeNull();
  });
  it("stays out of it when the mailbox holds two different accounts", () => {
    expect(workedOutExpiry("club_itc", [read("club_itc", "2026-03-01", 9000, { account_tail: "11" }), read("club_itc", "2026-04-01", 100, { account_tail: "22" })])).toBeNull();
  });
  it.each(["krisflyer", "jal", "air_india", "marriott", "hilton"])("%s is never moved by a changed balance", (program) => {
    expect(workedOutExpiry(program, [read(program, "2026-03-01", 1000), read(program, "2026-04-01", 9000)])).toBeNull();
  });
});

describe("Hilton's stay email", () => {
  const source = (title: string) => ({ id: "m", title, at: "2026-03-12T06:00:00Z", url: "https://mail.google.com/m" });
  const body = "Silver Member #1234567890 ( # )4,200 Points";
  it("reads the day of the stay, day first", () => {
    const r = readRewardEmail("noreply@h5.hilton.com", body, source("Thank you for your recent stay on 05-03-2026 at Example Garden Inn"))!;
    expect(r).toMatchObject({ balance: 4200, activity_on: "2026-03-05" });
    expect(workedOutExpiry("hilton", [r])).toEqual({ on: "2028-03-05", seen: "2026-03-12" });
  });
  it.each(["Your monthly statement", "Thank you for your recent stay on 31-02-2026 at Example", "Thank you for your recent stay on 20-03-2026 at Example"])("ignores %j", (title) => {
    expect(readRewardEmail("noreply@h5.hilton.com", body, source(title))).not.toHaveProperty("activity_on"); // no day, an impossible one, one after the email
  });
});

describe("saving it", () => {
  const history = [read("club_itc", "2026-08-31", 8000), read("club_itc", "2026-09-30", 3000)];
  const now = history[1];
  const worked = { points_expire_on: "2028-08-31", expiry_as_of: "2026-09-30", expiry_worked_out: true };

  it("fills in a missing date and marks it as worked out", () => {
    expect(planLoyaltyFields(now, [row("Club ITC")], history).fields).toMatchObject(worked);
  });
  it("without the history it changes no date, as before", () => {
    expect(planLoyaltyFields(now, [row("Club ITC")]).fields).not.toHaveProperty("points_expire_on");
  });
  it("moves a typed date on only for something that happened after it was typed", () => {
    const typed = (points_expire_on: string, expiry_as_of: string) => row("Club ITC", { source: "manual", updated_at: `${expiry_as_of}T06:00:00Z`, points_expire_on, expiry_as_of });
    expect(planLoyaltyFields(now, [typed("2027-05-01", "2026-07-01")], history).fields).toMatchObject(worked);
    // Typed since: he has looked at the account more recently than the emails.
    expect(planLoyaltyFields(now, [typed("2027-05-01", "2026-12-28")], history).fields).toEqual({});
  });
  it("never brings a date forward", () => {
    expect(planLoyaltyFields(now, [row("Club ITC", { points_expire_on: "2029-01-01", expiry_as_of: "2026-01-01" })], history).fields).not.toHaveProperty("points_expire_on");
  });
  it("a date the programme states replaces a worked-out one, even when it is earlier", () => {
    const before = row("Accor ALL", { points_expire_on: "2027-06-01", expiry_as_of: "2026-07-01", expiry_worked_out: true });
    const notice = read("accor", "2026-09-28", 5000, { expires_on: "2026-12-28" });
    expect(planLoyaltyFields(notice, [before], [notice]).fields).toMatchObject({ points_expire_on: "2026-12-28", expiry_as_of: "2026-09-28", expiry_worked_out: false });
  });
  it("saves nothing new the second time", () => {
    const saved = row("Club ITC", { points_balance: 3000, updated_at: "2026-09-30T00:00:00Z", ...worked });
    expect(planLoyaltyFields(now, [saved], history).fields).toEqual({});
  });
  it("an account with no points left gets no date", () => {
    const gone = [read("accor", "2026-03-01", 100), read("accor", "2026-04-01", 900), read("accor", "2026-06-01", 0)];
    expect(planLoyaltyFields(gone[2], [row("Accor ALL")], gone).fields).not.toHaveProperty("points_expire_on");
  });
  it("his emails never touch a family member's account", () => {
    const asha = row("Club ITC", { id: "asha", owner: "Asha" });
    expect(planLoyaltyFields(now, [asha], history).id).toBeNull();
    expect(planLoyaltyFields(now, [asha, row("Club ITC")], history)).toMatchObject({ id: "l1", fields: worked });
  });
});

describe("the daily reminder", () => {
  const NOW = new Date("2026-12-08T12:00:00Z");
  const state = { ...emptyRewardsState("u"), readings: [read("accor", "2026-09-28", 5000, { expires_on: "2026-12-28" })] };
  it("stops repeating an old notice once a later day proves the points live on", () => {
    const old = row("Accor ALL", { points_expire_on: "2026-12-28", expiry_as_of: "2026-09-28" });
    expect(buildRewardAlerts(state, [old], [], NOW).some((a) => a.on === "2026-12-28")).toBe(true);
    const moved = { ...old, points_expire_on: "2027-10-10", expiry_as_of: "2026-11-20" };
    expect(buildRewardAlerts(state, [moved], [], NOW).some((a) => a.on === "2026-12-28")).toBe(false);
  });
  it("keeps the notice when the later date was only there before it", () => {
    const stale = row("Accor ALL", { points_expire_on: "2027-10-10", expiry_as_of: "2026-08-01" });
    expect(buildRewardAlerts(state, [stale], [], NOW).some((a) => a.on === "2026-12-28")).toBe(true);
  });
  it("names whose account it is, and never shows his emails against it", () => {
    const asha = row("Accor ALL", { owner: "Asha", points_expire_on: "2026-12-20", expiry_as_of: "2026-12-01" });
    const alerts = buildRewardAlerts(state, [asha], [], NOW).filter((a) => a.on);
    expect(alerts.map((a) => [a.on, a.title])).toEqual([["2026-12-20", "Accor ALL (Asha): recorded expiry 2026-12-20"]]);
  });
});
