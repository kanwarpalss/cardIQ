import { describe, it, expect, vi } from "vitest";
import { wholePoints, readRewardEmail, rewardBody } from "./readers";
import { dailyDue, expiryDays, istDay, rulesDue, validDay } from "./dates";
import { buildRewardAlerts, planLoyaltyFields, rewardsHealth, selectBalanceReadings, summarizeForAlerts } from "./plan";
import { emptyRewardsState, type RewardReading } from "./types";
import { checkOfficialRule, ruleExcerpt } from "./rules";
import { decodeRewardsState, rewardsReport } from "./storage";
import type { LoyaltyRow } from "../perks";

// Anonymized, source-shaped fixtures. No live membership IDs or voucher codes.
const UID = "00000000-0000-4000-8000-000000000001";
const NOW = new Date("2026-12-08T12:00:00Z");
const source = { id: "mail-1", title: "Account statement", at: "2026-12-07T12:00:00Z", url: "https://mail.google.com/mail/u/0/#all/mail-1" };
const loyalty = (fields: Partial<LoyaltyRow> = {}): LoyaltyRow => ({ id: "l1", program_name: "Accor ALL", program_type: "hotel",
  member_id: null, tier: null, tier_expires_on: null, points_balance: 100, points_expire_on: null,
  linked_card: null, notes: null, updated_at: "2026-09-01T00:00:00Z", source: "parsed", ...fields });

describe("strict rewards input", () => {
  it.each(["1,,0", ",123", "123,", "12,34", "-1", "NaN", "1e3", "1.5", "999999999.99", "1000000000"])("rejects %s", (v) => expect(wholePoints(v)).toBeNull());
  it.each([["0", 0], ["2,08,452", 208452], ["218,406", 218406], ["3680.00", 3680]])("reads %s", (s, n) => expect(wholePoints(String(s))).toBe(n));
  it.each(["2027-02-29", "2026-02-31", "2026-13-01", "2026-2-03", "junk"])("rejects impossible date %s", (s) => expect(validDay(s)).toBe(false));
  it("accepts leap day and uses India midnight exactly", () => {
    expect(validDay("2028-02-29")).toBe(true);
    expect(istDay(new Date("2026-12-08T18:29:59Z"))).toBe("2026-12-08");
    expect(istDay(new Date("2026-12-08T18:30:00Z"))).toBe("2026-12-09");
    expect(expiryDays("2026-12-10", new Date("2026-12-08T18:30:00Z"))).toBe(1);
  });
});

describe("personal email evidence", () => {
  it("retains a personal balance when only the plain MIME alternative contains it", () => {
    const plain = "Silver Member #1234567890 ( # )40,918 Points";
    const html = `<p>${"Explore hotels and seasonal offers. ".repeat(30)}</p>`;
    expect(readRewardEmail("noreply@h5.hilton.com", rewardBody(plain, html), source)?.balance).toBe(40918);
  });
  it("accepts the real IMAP name/address envelope without trusting a display-name address", () => {
    const t = "Silver Member #1234567890 ( # )40,918 Points";
    expect(readRewardEmail("Hilton Honors noreply@h5.hilton.com", t, source)?.balance).toBe(40918);
    expect(readRewardEmail("Hilton <noreply@h5.hilton.com> evil@attacker.test", t, source)).toBeNull();
  });
  it("reads Qatar expiry without confusing Qpoints, expiry and statement dates", () => {
    const t = "Privilege Club Burgundy 123456 Your Avios 3,682 Avios expiry date Qpoints Qcredits 15 October 2029 33 0 Balance as of 28 October 2026";
    expect(readRewardEmail("Qatar <member@loyalty.qatarairways.com>", t, source)).toMatchObject({ balance: 3682, expires_on: "2029-10-15", as_of: "2026-10-28" });
    expect(readRewardEmail("member@qatarairways.com.bad.test", t, source)).toBeNull();
    expect(readRewardEmail("member@qatarairways.com", t.replace("3,682", "3,514.5"), source)).toBeNull();
  });
  it("reads HTML/ALT when the plain part is undefined, without reading a promo as a balance", () => {
    const body = rewardBody("undefined", '<img alt="Silver Elite 218,406 points"><p>My account</p>');
    expect(readRewardEmail("mail@email-marriott.com", body, source)).toMatchObject({ balance: 218406, tier: "Silver Elite" });
    expect(readRewardEmail("mail@email-marriott.com", "Earn 218,406 points on stays. Silver Elite benefits await.", source)).toBeNull();
  });
  it("reads Accor account footer, not a preceding promotional amount", () => {
    const body = "Earn 3,000 Reward points. My ALL account Member Name 123456 168,745 Reward points(1) Classic";
    expect(readRewardEmail("mail@mail.all.com", body, source)).toMatchObject({ balance: 168745, tier: "Classic" });
    expect(readRewardEmail("mail@mail.all.com", "Earn 3,000 Reward points.", source)).toBeNull();
  });
  it("does not mistake a promoted Accor tier for the personal account tier", () => {
    const body = "Get Gold status with this offer. My ALL account Member Name 123456 168,745 Reward points Classic";
    expect(readRewardEmail("mail@mail.all.com", body, source)?.tier).toBe("Classic");
  });
  it("reads the explicit KrisFlyer tier header independently of the balance date", () => {
    const body = "Tier Status: KrisFlyer Elite Gold Membership No: 123456 ACCOUNT SUMMARY AS OF 01 Dec 2026 131527 CURRENT KRISFLYER MILES";
    expect(readRewardEmail("mail@email.singaporeair.com", body, source)).toMatchObject({ tier: "KrisFlyer Elite Gold", tier_as_of: "2026-12-07", as_of: "2026-12-01" });
  });
  it("keeps zero KrisFlyer expiry buckets and positive month-specific batches separate", () => {
    const body = "ACCOUNT SUMMARY AS OF 01 Nov 2026 55485 CURRENT KRISFLYER MILES EXPIRING KRISFLYER MILES 0 in Dec 2026 120 in Jan 2027 75 in Mar 2027";
    const r = readRewardEmail("mail@email.singaporeair.com", body, source)!;
    expect(r.batches).toEqual([{ on: "2026-12-31", amount: 0 }, { on: "2027-01-31", amount: 120 }, { on: "2027-03-31", amount: 75 }]);
    expect(readRewardEmail("mail@email.singaporeair.com", body.replace("55485", "100"), source)).toBeNull();
  });
  it("reads an Axis account balance without assigning it to a guessed card", () => {
    const body = "Customer ID XXXXX7489 Total Points Spent Total Points Balance REF-1 / REF-2 RTR Online 06-12-2026 15:26:28 300.0 724386.0";
    expect(readRewardEmail("edgerewards@axis.bank.in", body, source)).toMatchObject({ program: "axis_edge", balance: 724386, account_tail: "7489" });
    expect(readRewardEmail("edgerewards@axis.bank.in.bad.test", body, source)).toBeNull();
  });
  it("reads the real older ISO-dated KrisFlyer layout and legacy Flying Returns statement", () => {
    expect(readRewardEmail("mail@email.singaporeair.com", "ACCOUNT SUMMARY AS OF 2026-03-01 32760 CURRENT KRISFLYER MILES 0 in Mar 2026", source))
      .toMatchObject({ balance: 32760, as_of: "2026-03-01" });
    expect(readRewardEmail("mail@flyai.airindia.com", "Flying Returns Monthly Statement as on 29 th February 2024. 0 Redeemable Points Balance", source))
      .toMatchObject({ balance: 0, as_of: "2024-02-29" });
  });
});

describe("expiry and manual balance safety", () => {
  const old: RewardReading = { program: "accor", as_of: "2026-09-28", balance: 218680, expires_on: "2026-12-28",
    source: { ...source, id: "old", at: "2026-09-28T12:00:00Z" } };
  it("keeps an earlier explicit expiry unresolved after a newer lower balance", () => {
    const s = emptyRewardsState(UID);
    s.readings = [old, { program: "accor", balance: 168745, as_of: "2026-10-19", source: { ...source, at: "2026-10-19T12:00:00Z" } }];
    const a = buildRewardAlerts(s, [loyalty()], [], NOW);
    expect(a.some((x) => x.on === "2026-12-28" && /unresolved/.test(x.detail) && /1,68,745/.test(x.detail))).toBe(true);
  });
  it("retains same-day manual entries and refuses duplicate programme accounts", () => {
    const r = { ...old, as_of: "2026-12-08" };
    expect(planLoyaltyFields(r, [loyalty({ source: "manual", updated_at: "2026-12-08T10:00:00Z" })]).fields).toEqual({});
    expect(planLoyaltyFields(r, [loyalty(), loyalty({ id: "l2" })]).reason).toMatch(/Multiple/);
  });
  it("retains the imminent manual expiry against an older far-future email expiry", () => {
    const s = emptyRewardsState(UID);
    s.readings = [{ ...old, as_of: "2026-12-07", expires_on: "2027-12-28", source }];
    const manual = loyalty({ source: "manual", updated_at: "2026-12-08T10:00:00Z", points_expire_on: "2026-12-10" });
    expect(buildRewardAlerts(s, [manual], [], NOW).some((a) => a.on === "2026-12-10")).toBe(true);
  });
  it("selects balance and tier independently without promoting the balance date", () => {
    const r = selectBalanceReadings([{ program: "air_india", balance: 10000, as_of: "2026-11-01", source },
      { program: "air_india", balance: null, tier: "Red", as_of: "2026-12-08", source: { ...source, id: "tier", at: "2026-12-08T10:00:00Z" } }])[0];
    expect(r).toMatchObject({ balance: 10000, tier: "Red", as_of: "2026-11-01" });
  });
  it("updates a newer tier without replacing or refreshing a later manual balance", () => {
    const reading = selectBalanceReadings([{ program: "accor", balance: 100, as_of: "2026-11-01", source },
      { program: "accor", balance: null, tier: "Gold", as_of: "2026-12-07", source }])[0];
    const row = loyalty({ source: "manual", points_balance: 999, tier: "Silver", updated_at: "2026-12-01T00:00:00Z" });
    expect(planLoyaltyFields(reading, [row]).fields).toEqual({ tier: "Gold" });
  });
  it("a tier-only announcement never refreshes the saved balance timestamp", () => {
    const row = loyalty({ points_balance: 100, tier: "Silver", updated_at: "2026-11-01T00:00:00Z" });
    const reading = { program: "accor", balance: null, tier: "Gold", as_of: "2026-12-07", source };
    expect(planLoyaltyFields(reading, [row]).fields).toEqual({ tier: "Gold" });
  });
  it("ranks tier evidence by its own date when a statement balance is older", () => {
    const rows: RewardReading[] = [{ program: "krisflyer", balance: 100, as_of: "2026-12-01", tier: "Gold", tier_as_of: "2026-12-07", source },
      { program: "krisflyer", balance: 200, as_of: "2026-12-06", tier: "Silver", source }];
    expect(selectBalanceReadings(rows)[0]).toMatchObject({ balance: 200, as_of: "2026-12-06", tier: "Gold", tier_as_of: "2026-12-07" });
  });
  it("a recent tier-only account still has an unknown balance warning", () => {
    const row = loyalty({ points_balance: null, tier: "Gold", updated_at: "2026-12-07T00:00:00Z" });
    const alerts = buildRewardAlerts(emptyRewardsState(UID), [row], [], NOW);
    expect(alerts.some((a) => /balance unknown/.test(a.title))).toBe(true);
  });
  it("a balance-only update cannot hide a previously saved imminent expiry", () => {
    const manual = loyalty({ source: "manual", updated_at: "2026-12-01T10:00:00Z", points_expire_on: "2026-12-10" });
    const balance = { ...old, as_of: "2026-12-08", balance: 200, expires_on: undefined };
    const updated = { ...manual, ...planLoyaltyFields(balance, [manual]).fields } as LoyaltyRow;
    const s = emptyRewardsState(UID);
    s.readings = [{ ...old, expires_on: "2027-12-28" }, balance];
    expect(buildRewardAlerts(s, [updated], [], NOW).some((a) => a.on === "2026-12-10")).toBe(true);
  });
  it("receipt-supported refunds restore an expiring voucher instead of hiding it", () => {
    const s = emptyRewardsState(UID);
    const rows = summarizeForAlerts([{ id: "v1", brand: "Example", face_value: 5000, valid_till: "2026-12-10", gmail_message_id: "abc123" }],
      [{ id: "order", merchant: "Example", orderAt: "2026-12-01", draws: [{ voucherId: "v1", amount: 5000, evidence: "email" }] },
        { id: "refund", merchant: "Example", orderAt: "2026-12-02", draws: [{ voucherId: "v1", amount: -5000, evidence: "email" }] }]);
    expect(rows[0].confirmed_drawn).toBe(0);
    expect(buildRewardAlerts(s, [], rows, NOW)).toHaveLength(1);
  });
  it("a newer balance does not write a null expiry over an existing one", () => {
    const { expires_on: _, ...r } = { ...old, as_of: "2026-12-07" };
    expect(planLoyaltyFields(r, [loyalty({ points_expire_on: "2026-12-28" })]).fields).not.toHaveProperty("points_expire_on");
  });
  it("inferred full use cannot silence a voucher expiry", () => {
    const s = emptyRewardsState(UID);
    const v = { id: "v1", brand: "Example", face_value: 5000, valid_till: "2026-12-10", gmail_message_id: "mail-v", confirmed_drawn: 0, inferred_drawn: 5000 };
    expect(buildRewardAlerts(s, [], [v], NOW)).toHaveLength(1);
    expect(buildRewardAlerts(s, [], [{ ...v, confirmed_drawn: 5000, inferred_drawn: 0 }], NOW)).toHaveLength(0);
  });
  it("keeps the expiry when receipt-supported use is one paise short", () => {
    const s = emptyRewardsState(UID);
    const voucher = { id: "v1", brand: "Example", face_value: 100, valid_till: "2026-12-10", gmail_message_id: "mail-v",
      confirmed_drawn: 99.99, inferred_drawn: 0.01 };
    expect(buildRewardAlerts(s, [], [voucher], NOW)).toHaveLength(1);
    expect(buildRewardAlerts(s, [], [{ ...voucher, confirmed_drawn: 100 }], NOW)).toHaveLength(0);
  });
  it("puts an actionable upcoming deadline ahead of already-passed voucher deadlines", () => {
    const base = { brand: "Example", face_value: 1000, gmail_message_id: "abc", confirmed_drawn: 0, inferred_drawn: 0 };
    const alerts = buildRewardAlerts(emptyRewardsState(UID), [], [{ ...base, id: "past", valid_till: "2026-12-01" },
      { ...base, id: "future", valid_till: "2026-12-10" }], NOW);
    expect(alerts[0].on).toBe("2026-12-10"); expect(alerts.find((a) => a.on === "2026-12-01")?.severity).toBe("warning");
  });
});

describe("failure-sensitive scheduler and official-rule checks", () => {
  it("detects a policy change beyond the displayed excerpt limit", async () => {
    const prefix = Array.from({ length: 500 }, (_, i) => `Reward points clause ${i} applies to every participating member.`).join(" ");
    const rule = { key: "long", name: "Long policy", url: "https://example.test/terms", marker: /Reward points/ };
    const first = await checkOfficialRule(rule, undefined, NOW, vi.fn(async () => new Response(prefix + " Tier status requires ten eligible nights.")) as unknown as typeof fetch);
    const later = new Date("2026-12-14T12:00:00Z");
    const second = await checkOfficialRule(rule, first, later, vi.fn(async () => new Response(prefix + " Tier status requires twenty eligible nights.")) as unknown as typeof fetch);
    expect(second.error).toBeNull(); expect(second.hash).not.toBe(first.hash); expect(second.changed_at).toBe(later.toISOString());
    expect(second.excerpt.length).toBeLessThanOrEqual(18000);
  });
  it("retries partial checks and does not let a future success suppress work", () => {
    expect(dailyDue("2026-12-08T10:00:00Z", NOW, false)).toBe(false);
    expect(dailyDue("2026-12-08T10:00:00Z", NOW, true)).toBe(true);
    expect(dailyDue("2026-12-09T10:00:00Z", NOW, false)).toBe(true);
    expect(rulesDue("2026-12-02T12:00:00Z", NOW)).toBe(true);
  });
  it.each([null, "junk", "2026-12-09T00:00:00Z", "2026-12-01T00:00:00Z"])("never gives a green to invalid/stale success %s", (t) => {
    const s = emptyRewardsState(UID); s.last_success_at = t;
    expect(rewardsHealth(s, NOW).ok).toBe(false);
  });
  it("does not hide errors or a crashed run behind an earlier success", () => {
    const s = emptyRewardsState(UID); s.last_success_at = "2026-12-08T10:00:00Z"; s.errors = ["mailbox failed"];
    expect(rewardsHealth(s, NOW).ok).toBe(false);
    s.errors = []; s.started_at = "2026-12-08T11:00:00Z";
    expect(rewardsHealth(s, NOW).ok).toBe(false);
  });
  it("HTTP 200 CAPTCHA does not refresh the official-rule timestamp", async () => {
    const old = { key: "test", name: "Test", url: "https://example.test/terms", checked_at: "2026-12-01T00:00:00Z", attempted_at: "2026-12-01T00:00:00Z", hash: "old", excerpt: "Old readable rules", error: null };
    const fake = vi.fn(async () => new Response("Verify you are human CAPTCHA")) as unknown as typeof fetch;
    const r = await checkOfficialRule({ ...old, marker: /points/i }, old, NOW, fake);
    expect(r.checked_at).toBe(old.checked_at); expect(r.error).toBeTruthy(); expect(r.hash).toBe("old");
  });
  it("extracts actual expiry clauses and rejects a generic login page", () => {
    const text = "Official Loyalty Programme. ".repeat(15) + "Members retain their points only with qualifying activity. All points expire after twenty four consecutive months of inactivity. The expiry date is shown in each member account. A tier status has separate qualification requirements.";
    expect(ruleExcerpt(text, /Loyalty/)).toContain("twenty four");
    expect(() => ruleExcerpt("Login to your account. ".repeat(50), /Loyalty/)).toThrow();
  });
});

describe("private audit boundary", () => {
  it("refuses corrupt and wrong-owner audit state", () => {
    expect(() => decodeRewardsState("{", UID)).toThrow();
    const s = emptyRewardsState(UID);
    expect(() => decodeRewardsState(JSON.stringify(s), "other-user")).toThrow();
    expect(() => decodeRewardsState(JSON.stringify({ ...s, pending: -1 }), UID)).toThrow();
  });
  it("browser reports do not expose account-matching keys or the raw evidence ledger", () => {
    const s = emptyRewardsState(UID); s.axis_links = [{ account_tail: "1234", card_id: "private-id" }];
    const report = rewardsReport(s);
    expect(report).not.toHaveProperty("axis_links"); expect(report).not.toHaveProperty("readings"); expect(report).not.toHaveProperty("user_id");
  });
});
