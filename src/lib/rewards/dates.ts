const DAY = 86400000;
/** The Indian calendar day, YYYY-MM-DD. India never changes its clocks, so adding 5½ hours is exact. */
export const istDay = (at: Date | string | number) => new Date(new Date(at).getTime() + 330 * 60000).toISOString().slice(0, 10);

export function validDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const t = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === value;
}
export function expiryDays(on: string, now: Date): number | null {
  return validDay(on) ? Math.round((Date.parse(`${on}T00:00:00Z`) - Date.parse(`${istDay(now)}T00:00:00Z`)) / DAY) : null;
}
export function ageHours(at: string | null | undefined, now: Date): number | null {
  const t = at ? Date.parse(at) : NaN;
  const age = (now.getTime() - t) / 3600000;
  return Number.isFinite(age) && age >= 0 ? age : null;
}
/** Hourly PM2 wakeups retry failures; a completed daily scan is not repeated. */
export function dailyDue(lastSuccess: string | null, now: Date, incomplete: boolean): boolean {
  if (incomplete || ageHours(lastSuccess, now) == null) return true;
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hour12: false }).format(now));
  return ageHours(lastSuccess, now)! > 36 || istDay(new Date(lastSuccess!)) !== istDay(now) && hour >= 8;
}
/** Six-day refresh leaves a full day for retries before the seven-day ceiling. */
export function rulesDue(checkedAt: string | null, now: Date): boolean {
  const age = ageHours(checkedAt, now);
  return age == null || age >= 6 * 24;
}
