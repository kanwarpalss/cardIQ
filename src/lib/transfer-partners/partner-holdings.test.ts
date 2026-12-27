import { describe, expect, it } from "vitest";
import type { LoyaltyRow } from "../perks";
import type { RewardReading } from "../rewards/types";
import { transferSpecFor, TRANSFER_SPECS } from "./cards";
import { PARTNER_GUIDES } from "./partner-guides";
import { PROGRAMS, type ProgramKey } from "./programs";
import { partnerAccounts, partnerExpiries, redemptionGap } from "./partner-holdings";

describe("dated Magnus partner terms", () => {
  it.each([
    ["2026-12-31T18:29:59.999Z", 4, 4, 2],
    ["2026-12-31T18:30:00.000Z", 2, 3, 3],
    ["2027-01-01T00:00:00.000Z", 2, 3, 3],
  ])("selects the partner-specific rates at %s", (at, a, b, indigo) => {
    const spec = transferSpecFor("axis_magnus_burgundy", new Date(at))!;
    const ratio = (program: ProgramKey) => spec.partners.find(partner => partner.program === program)?.ratio;
    expect(ratio("air_india")).toEqual({ from: 5, to: a });
    expect(ratio("postcard")).toEqual({ from: 5, to: b });
    expect(ratio("indigo")).toEqual({ from: 5, to: indigo });
    expect(ratio("accor")).toEqual({ from: 5, to: 2 });
  });

  it("keeps the source catalog and other issuers intact when looking up different dates", () => {
    const original = structuredClone(TRANSFER_SPECS);
    const december = new Date("2026-12-31T18:29:59.999Z");
    const january = new Date("2026-12-31T18:30:00.000Z");
    expect(transferSpecFor("axis_magnus_burgundy", january)?.rules[0]).toContain("1,50,000");
    expect(transferSpecFor("axis_magnus_burgundy", december)).toEqual(original.axis_magnus_burgundy);
    expect(transferSpecFor("hsbc_travelone", january)).toEqual(original.hsbc_travelone);
    expect(transferSpecFor("constructor", january)).toBeUndefined();
    expect(TRANSFER_SPECS).toEqual(original);
  });

  it("covers every programme’s best use and expiry in the guide", () => {
    for (const program of Object.keys(PROGRAMS) as ProgramKey[]) {
      expect(PARTNER_GUIDES[program]?.use, program).toBeTruthy();
      expect(PARTNER_GUIDES[program]?.expiry, program).toBeTruthy();
      expect(PARTNER_GUIDES[program]?.sources.length, program).toBeGreaterThan(0);
    }
  });
});

const jan = "2027-01-31";
const mar = "2027-03-31";
const reading = (asOf: string, fields: Partial<RewardReading> = {}): RewardReading => ({
  program: "krisflyer", as_of: asOf, balance: 500,
  source: { id: "example-message", url: "https://example.com/private-source", at: `${asOf}T02:00:00Z`, title: "Example" },
  ...fields,
});
const older = reading("2026-11-01", { batches: [{ on: jan, amount: 200 }, { on: mar, amount: 100 }] });
const latest = reading("2026-12-01", { batches: [{ on: jan, amount: 75 }] });

describe("statement expiry amounts", () => {
  it("shows only the latest balance statement’s batches and leaves the balance and identifiers private", () => {
    const input = [reading("2026-12-10", { balance: null, tier: "Gold" }), older, latest];
    expect(partnerExpiries(input)).toEqual([{ program: "krisflyer", asOf: "2026-12-01", batches: [{ on: jan, amount: 75 }] }]);
  });

  it.each([[undefined], [[]], [[{ on: jan, amount: 0 }]]])(
    "does not reuse an older positive batch when the newest statement gives %j", batches => {
      const result = partnerExpiries([older, { ...latest, batches }]);
      expect(result.flatMap(row => row.batches)).toEqual([]);
    },
  );

  it.each([
    [[{ on: jan, amount: 250 }, { on: mar, amount: 251 }]],
    [[{ on: jan, amount: 200 }, { on: jan, amount: 201 }]],
    [[{ on: "2027-02-29", amount: 75 }]],
    [[{ on: jan, amount: -1 }]],
    [[{ on: jan, amount: 1.5 }]],
  ])("drops malformed or impossible batches %j", batches => {
    expect(partnerExpiries([older, { ...latest, batches }])).toEqual([]);
  });

  it("suppresses expiry evidence when more than one account may own it", () => {
    expect(partnerExpiries([{ ...older, account_tail: "123456" }, { ...latest, account_tail: "987654" }])).toEqual([]);
    expect(partnerExpiries([older, { ...latest, account_tail: "987654" }])).toEqual([]);
  });
});

const account = (points: number | null): LoyaltyRow => ({
  id: "example-account", program_name: "Air India – Maharaja Club", program_type: "airline",
  points_balance: points, source: "manual", updated_at: "2026-12-01T00:00:00Z",
  member_id: null, tier: null, tier_expires_on: null, points_expire_on: null, linked_card: null, notes: null,
});

describe("saved balance comparison", () => {
  it.each([[[]], [[null]], [[65, null]], [[65, 60]], [[-1]], [[NaN]], [[0.5]]])(
    "leaves a redemption gap unknown for %j", balances => {
      expect(redemptionGap(100, balances.map(account))).toBeNull();
    },
  );
  it.each([[0, 100], [65, 35], [100, 0], [101, 0]])("computes the gap from %s as %s", (balance, gap) => {
    expect(redemptionGap(100, [account(balance)])).toBe(gap);
  });
  it("matches programme aliases and retains both accounts even when one balance is unknown", () => {
    expect(partnerAccounts([account(20), { ...account(null), id: "second", program_name: "Flying Returns" }])
      .get("air_india")).toHaveLength(2);
  });
  it("handles whole PostgREST numerics returned as fixed-decimal text", () => {
    const row = account(65);
    expect(redemptionGap(100, [{ ...row, points_balance: "65.00" as unknown as number }])).toBe(35);
    expect(redemptionGap(100, [{ ...row, points_balance: "65.25" as unknown as number }])).toBeNull();
  });
});
