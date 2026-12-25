import { validDay } from "@/lib/rewards/dates";

export const STATEMENT_TIME_ZONE = "Asia/Kolkata";

export type StatementPeriod = {
  value: string;
  label: string;
  from: string;
  to: string;
};

export function isStatementDay(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 31;
}

const monthLabel = new Intl.DateTimeFormat("en-IN", {
  month: "short", year: "numeric", timeZone: "UTC",
});

function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function followingDay(date: Date): string {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + 1);
  return dayKey(next);
}

function closingDate(month: Date, offset: number, day: number): Date {
  const close = new Date(month);
  close.setUTCMonth(close.getUTCMonth() + offset + 1, 0);
  close.setUTCDate(Math.min(day, close.getUTCDate()));
  return close;
}

/** The configured close day belongs to the ending cycle in India. */
export function statementOptions(day: number, today: string, firstTxnDay?: string): StatementPeriod[] {
  if (!isStatementDay(day) || !validDay(today) || today < "0100-01-01") return [];
  const month = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
  const latestOffset = dayKey(closingDate(month, 0, day)) < today ? 0 : -1;
  const latestClose = closingDate(month, latestOffset, day);
  const options = [{ value: "current", label: "Since last statement", from: followingDay(latestClose), to: today }];
  if (!firstTxnDay || firstTxnDay < "0100-01-01" || !validDay(firstTxnDay)) return options;

  let close = latestClose;
  for (let offset = latestOffset - 1; dayKey(close) >= firstTxnDay; offset--) {
    const previous = closingDate(month, offset, day);
    const to = dayKey(close);
    options.push({ value: to.slice(0, 7), label: monthLabel.format(close), from: followingDay(previous), to });
    close = previous;
  }
  return options;
}
