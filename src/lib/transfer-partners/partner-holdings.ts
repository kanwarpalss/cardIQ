import { validDay } from "../rewards/dates";
import type { ExpiryBatch, RewardReading } from "../rewards/types";
import type { LoyaltyRow } from "../perks";
import { matchProgram } from "./math";
import { PROGRAMS, type ProgramKey } from "./programs";

export type PartnerExpiry = {
  program: ProgramKey;
  asOf: string;
  batches: ExpiryBatch[];
};

/** Project only the latest balance statement for an unambiguous programme.
 * A later balance statement can leave the expiry breakdown unknown. */
export function partnerExpiries(readings: RewardReading[]): PartnerExpiry[] {
  const grouped = new Map<ProgramKey, RewardReading[]>();
  for (const reading of readings) {
    if (!Object.hasOwn(PROGRAMS, reading.program) || !validDay(reading.as_of) ||
        !Number.isFinite(Date.parse(reading.source.at))) continue;
    const key = reading.program as ProgramKey;
    const group = grouped.get(key) ?? [];
    group.push(reading);
    grouped.set(key, group);
  }

  const out: PartnerExpiry[] = [];
  for (const [program, group] of grouped) {
    if (new Set(group.map(reading => reading.account_tail ?? "")).size > 1) continue;
    const latest = group
      .filter(reading => Number.isSafeInteger(reading.balance) && reading.balance! >= 0)
      .sort((a, b) => b.as_of.localeCompare(a.as_of) || Date.parse(b.source.at) - Date.parse(a.source.at))[0];
    if (!latest || !Array.isArray(latest.batches) || !latest.batches.length) continue;
    const batches = latest.batches;
    if (batches.some(batch => !batch || !validDay(batch.on) || !Number.isSafeInteger(batch.amount) || batch.amount < 0) ||
        new Set(batches.map(batch => batch.on)).size !== batches.length ||
        batches.reduce((sum, batch) => sum + batch.amount, 0) > latest.balance!) continue;
    out.push({ program, asOf: latest.as_of, batches: batches.filter(batch => batch.amount > 0).sort((a, b) => a.on.localeCompare(b.on)) });
  }
  return out;
}

export function balanceOf(row: LoyaltyRow): number | null {
  const value: unknown = row.points_balance;
  if (value == null || (typeof value === "string" && !/^\d+(?:\.0+)?$/.test(value))) return null;
  if (typeof value !== "number" && typeof value !== "string") return null;
  const balance = Number(value);
  return Number.isSafeInteger(balance) && balance >= 0 ? balance : null;
}

export function partnerAccounts(rows: LoyaltyRow[]): Map<ProgramKey, LoyaltyRow[]> {
  const accounts = new Map<ProgramKey, LoyaltyRow[]>();
  for (const row of rows) {
    const key = matchProgram(row.program_name);
    if (!key) continue;
    const group = accounts.get(key) ?? [];
    group.push(row);
    accounts.set(key, group);
  }
  return accounts;
}

export function redemptionGap(target: number, rows: LoyaltyRow[]): number | null {
  if (rows.length !== 1 || !Number.isSafeInteger(target) || target <= 0) return null;
  const balance = balanceOf(rows[0]);
  return balance === null ? null : Math.max(0, target - balance);
}
