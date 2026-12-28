import { workedOutExpiry } from "./activity";
import { matchProgram } from "../transfer-partners/math";
import type { LoyaltyRow } from "../perks";
import { ageHours, expiryDays, validDay, istDay } from "./dates";
import { programName } from "./readers";
import type { RewardAlert, RewardReading, RewardsState } from "./types";
import { fullyDrawn, receiptOrManualDraw, summarizeVoucherLedger, type LedgerOrder } from "../voucher-ledger";

export function newestReadings(readings: RewardReading[]): RewardReading[] {
  return [...readings].sort((a, b) => b.as_of.localeCompare(a.as_of) || b.source.at.localeCompare(a.source.at));
}

/** A tier announcement never replaces balance evidence or refreshes its date. */
export function selectBalanceReadings(readings: RewardReading[]): RewardReading[] {
  const groups = new Map<string, RewardReading[]>();
  for (const r of newestReadings(readings)) {
    const key = `${r.program}:${r.account_tail ?? ""}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups.values()].map((group) => {
    const base = group.find((r) => r.balance != null) ?? group[0];
    const tier = group.filter((r) => r.tier).sort((a, b) => (b.tier_as_of ?? b.as_of).localeCompare(a.tier_as_of ?? a.as_of) || b.source.at.localeCompare(a.source.at))[0];
    return { ...base, tier: tier?.tier, tier_as_of: tier?.tier_as_of ?? tier?.as_of };
  });
}

/** What the mailbox says about his own account. The emails are his, so a
 *  family member's account in the same programme is never touched. `history` is
 *  every reading kept so far: it can prove the points last longer. */
export function planLoyaltyFields(reading: RewardReading, rows: LoyaltyRow[], history: RewardReading[] = []): {
  id: string | null; fields: Record<string, string | number | boolean | null>; reason?: string;
} {
  const matches = rows.filter((r) => !r.owner && matchProgram(r.program_name) === reading.program);
  if (matches.length > 1) return { id: null, fields: {}, reason: "Multiple saved accounts match this programme; identity needs review" };
  const row = matches[0];
  // A date-only reading cannot establish that it is later than a same-day manual edit.
  const accepts = (day: string) => !row || row.updated_at.slice(0, 10) < day || row.source === "parsed" && row.updated_at.slice(0, 10) === day;
  const balanceAllowed = accepts(reading.as_of);
  const fields: Record<string, string | number | boolean | null> = {};
  if (balanceAllowed && reading.balance != null && (!row || Number(row.points_balance) !== reading.balance || row.updated_at.slice(0, 10) < reading.as_of)) {
    fields.points_balance = reading.balance;
  }
  if (reading.tier && accepts(reading.tier_as_of ?? reading.as_of) && reading.tier !== row?.tier) fields.tier = reading.tier;
  if (balanceAllowed && reading.expires_on && (reading.expires_on !== row?.points_expire_on || row.expiry_worked_out)) {
    fields.points_expire_on = reading.expires_on;
    fields.expiry_as_of = reading.as_of;
    fields.expiry_worked_out = false;
  }
  // Only a later proof can move a date someone stated, and only forward.
  const proved = Number(fields.points_balance ?? row?.points_balance ?? 0) > 0 ? workedOutExpiry(reading.program, history) : null;
  const stated = (fields.points_expire_on ?? row?.points_expire_on ?? "") as string;
  const statedOn = (fields.expiry_as_of ?? row?.expiry_as_of ?? "") as string;
  if (proved && proved.on > stated && proved.seen > statedOn) {
    fields.points_expire_on = proved.on;
    fields.expiry_as_of = proved.seen;
    fields.expiry_worked_out = true;
  }
  if (Object.hasOwn(fields, "points_balance") || !row && Object.keys(fields).length) {
    if (!row && reading.balance == null) fields.points_balance = null;
    fields.source = "parsed";
    fields.updated_at = `${reading.as_of}T00:00:00Z`;
  }
  if (!Object.keys(fields).length && !balanceAllowed) return { id: row!.id, fields, reason: "Newer or same-day saved entry retained" };
  return { id: row?.id ?? null, fields };
}

export type VoucherForAlert = { id: string; brand: string; face_value: number; valid_till: string | null;
  gmail_message_id: string; confirmed_drawn: number; inferred_drawn: number };

export function summarizeForAlerts(vouchers: Omit<VoucherForAlert, "confirmed_drawn" | "inferred_drawn">[], orders: LedgerOrder[]): VoucherForAlert[] {
  const bases = vouchers.map((v) => ({ id: v.id, faceValue: Number(v.face_value) }));
  const total = summarizeVoucherLedger(bases, orders);
  // Refunds always restore the warning conservatively; only receipt/manual positive use can silence it.
  const confirmed = summarizeVoucherLedger(bases, orders.map((o) => ({ ...o,
    draws: o.draws.filter((d) => receiptOrManualDraw(d.amount, d.evidence)) })));
  return vouchers.map((v) => ({ ...v, face_value: Number(v.face_value), confirmed_drawn: Math.max(0, confirmed.get(v.id)?.drawn ?? 0),
    inferred_drawn: Math.max(0, (total.get(v.id)?.drawn ?? 0) - (confirmed.get(v.id)?.drawn ?? 0)) }));
}
const num = (n: number) => n.toLocaleString("en-IN");
export function sortRewardAlerts(alerts: RewardAlert[], now: Date): RewardAlert[] {
  return alerts.map((a) => a.on && (expiryDays(a.on, now) ?? 0) < 0 ? { ...a, severity: "warning" as const } : a)
    .sort((a, b) => ({ urgent: 0, warning: 1, info: 2 })[a.severity] - ({ urgent: 0, warning: 1, info: 2 })[b.severity] ||
      Number(!!a.on && (expiryDays(a.on, now) ?? 0) < 0) - Number(!!b.on && (expiryDays(b.on, now) ?? 0) < 0) ||
      (a.on ?? "9999").localeCompare(b.on ?? "9999") || a.id.localeCompare(b.id));
}

export function buildRewardAlerts(state: RewardsState, loyalty: LoyaltyRow[], vouchers: VoucherForAlert[], now: Date): RewardAlert[] {
  const out: RewardAlert[] = [];
  const addExpiry = (id: string, title: string, detail: string, on: string, url?: string) => {
    const days = expiryDays(on, now);
    if (days == null || days > 60 || days < -30) return;
    out.push({ id, title, detail: `${detail} ${days < 0 ? "Recorded deadline has passed; current status needs checking." : `${days} day${days === 1 ? "" : "s"} left.`} (As of ${istDay(now)}.)`,
      severity: days <= 7 ? "urgent" : "warning", on, url });
  };
  for (const row of loyalty) {
    const key = matchProgram(row.program_name);
    const name = row.owner ? `${row.program_name} (${row.owner})` : row.program_name;
    const candidates = row.owner ? [] : newestReadings(state.readings.filter((r) => r.program === key));
    const all = row.source === "parsed" ? candidates : candidates.filter((r) => r.as_of > row.updated_at.slice(0, 10));
    const balance = all.find((r) => r.balance != null);
    const explicit = all.find((r) => r.expires_on);
    // A date typed, stated or proved after that notice has already answered it.
    const answered = !!explicit?.expires_on && !!row.points_expire_on && row.points_expire_on > explicit.expires_on && (row.expiry_as_of ?? "") > explicit.as_of;
    if (explicit?.expires_on && !answered && Number(balance?.balance ?? row.points_balance ?? 0) > 0) {
      const newerWithoutExpiry = balance && balance.source.at > explicit.source.at && !balance.expires_on;
      addExpiry(`points:${row.id}:${explicit.expires_on}`, `${name}: expiry ${explicit.expires_on}`,
        newerWithoutExpiry
          ? `Earlier expiry notice remains unresolved. Latest reported balance: ${num(balance.balance!)} as of ${balance.as_of}; a later balance alone does not prove an extension.`
          : `${explicit.balance == null ? "Points" : num(explicit.balance) + " points"} reported by the programme as of ${explicit.as_of}.`,
        explicit.expires_on, explicit.source.url);
    }
    if (row.points_expire_on && row.points_expire_on !== explicit?.expires_on && Number(row.points_balance ?? 0) > 0) {
      addExpiry(`saved-points:${row.id}:${row.points_expire_on}`, `${name}: recorded expiry ${row.points_expire_on}`,
        row.expiry_worked_out ? "Worked out from the programme's rule and your emails, so the real date can be a little later." : "Saved expiry remains unresolved. This may refer to part of the balance; a balance-only update does not clear it.", row.points_expire_on);
    }
    const batches = new Map<string, { amount: number; reading: RewardReading }>();
    for (const r of [...all].reverse()) for (const b of r.batches ?? []) batches.set(b.on, { amount: b.amount, reading: r });
    for (const [on, b] of batches) if (b.amount > 0) {
      addExpiry(`batch:${row.id}:${on}`, `${name}: ${num(b.amount)} miles expire ${on}`,
        `This expiry batch was stated as of ${b.reading.as_of}; it is not the whole balance. KrisFlyer deadlines are 23:59 Singapore time (21:29 IST).`, on, b.reading.source.url);
    }
    if (row.tier_expires_on) addExpiry(`tier:${row.id}:${row.tier_expires_on}`, `${name}: ${row.tier ?? "tier"} renewal`,
      "Recorded tier deadline; redeemable points and tier status have separate rules.", row.tier_expires_on);
    const balanceDay = balance?.as_of ?? (row.points_balance == null ? null : row.updated_at.slice(0, 10));
    const age = balanceDay ? ageHours(`${balanceDay}T00:00:00Z`, now) : null;
    if (age == null || age > 35 * 24) out.push({ id: `stale:${row.id}`, severity: "warning", title: `${name}: ${balanceDay ? "balance needs a fresher source" : "balance unknown"}`,
      detail: `Latest balance evidence: ${balanceDay ?? "unknown"}. A successful daily check does not make this snapshot current.`, url: balance?.source.url });
  }
  for (const v of vouchers) {
    if (!v.valid_till || fullyDrawn(v.confirmed_drawn, v.face_value)) continue;
    addExpiry(`voucher:${v.id}:${v.valid_till}`, `${v.brand}: voucher expiry ${v.valid_till}`,
      `Issued face value ₹${num(v.face_value)}. ${v.confirmed_drawn > 0 ? `₹${num(v.confirmed_drawn)} has receipt-supported drawdowns. ` : ""}Unused balance is not confirmed.${v.inferred_drawn > 0 ? " Likely usage does not prove it has been used." : ""}`,
      v.valid_till, `https://mail.google.com/mail/u/0/#all/${v.gmail_message_id}`);
  }
  for (const rule of state.rules) {
    const age = ageHours(rule.checked_at, now);
    if (rule.error || age == null || age >= 7 * 24) out.push({ id: `rule-failed:${rule.key}`, severity: "warning", title: `${rule.name}: official rules need checking`,
      detail: `${rule.error ?? "No successful official-source check within seven days"}. Last successful check: ${rule.checked_at?.slice(0, 10) ?? "never"}.`, url: rule.url });
    if (rule.changed_at && ageHours(rule.changed_at, now) != null && ageHours(rule.changed_at, now)! <= 14 * 24) out.push({
      id: `rule-change:${rule.key}:${rule.changed_at}`, severity: "warning", title: `${rule.name}: official rule text changed`,
      detail: "Expiry, activity or status wording changed. Review the dated official terms before relying on an older rule; personal expiry dates have not been guessed from this change.", url: rule.url });
  }
  return sortRewardAlerts(out, now);
}

export function rewardsHealth(state: Pick<RewardsState, "started_at" | "finished_at" | "last_success_at" | "errors" | "pending">, now: Date): { ok: boolean; text: string } {
  if (state.errors.length || state.pending) return { ok: false, text: state.pending ? `${state.pending} emails still need checking` : `Last check has ${state.errors.length} source or update problem(s)` };
  if (state.started_at && (!state.finished_at || state.started_at > state.finished_at)) {
    const age = ageHours(state.started_at, now);
    return { ok: false, text: age != null && age < 1 ? "Rewards check running" : "Rewards check did not finish" };
  }
  const age = ageHours(state.last_success_at, now);
  if (age == null) return { ok: false, text: "No valid successful rewards check recorded" };
  return age > 36 ? { ok: false, text: "Rewards updates are overdue" } : { ok: true, text: `Rewards checked ${Math.floor(age)} hours ago` };
}

export function readingIsUsable(r: RewardReading, now: Date): boolean {
  return validDay(r.as_of) && (r.balance == null || Number.isFinite(r.balance) && r.balance >= 0 && r.balance < 1e9) &&
    ageHours(r.source.at, now) != null && (!r.expires_on || validDay(r.expires_on));
}
export { programName };
