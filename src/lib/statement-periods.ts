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

const DAY_MS = 86_400_000;
const monthLabel = new Intl.DateTimeFormat("en-IN", {
  month: "short", year: "numeric", timeZone: "UTC",
});

function followingDay(day: string): string {
  return new Date(Date.parse(day) + DAY_MS).toISOString().slice(0, 10);
}

/** `offset` months from `month` (YYYY-MM), on `day` or the month's last day if it is shorter. */
function closingDate(month: string, offset: number, day: number): string {
  const close = new Date(`${month}-01T00:00:00Z`);
  close.setUTCMonth(close.getUTCMonth() + offset + 1, 0);
  close.setUTCDate(Math.min(day, close.getUTCDate()));
  return close.toISOString().slice(0, 10);
}

/** The closing day to expect in a month with no email: the nearest known one before it, else the first known. */
function expectedDay(known: string[], month: string): number {
  const near = known.filter((d) => d.slice(0, 7) <= month).at(-1) ?? known[0];
  // A close on 28 February may really be a 31st cut short.
  const monthEnd = followingDay(near).endsWith("-01");
  return monthEnd ? Math.max(...known.map((d) => Number(d.slice(8)))) : Number(near.slice(8));
}

/**
 * Statement windows, newest first, starting with the one still open.
 * `closes` are dates read from statement emails and always win. `day` is what the
 * person typed, used only when there are none. Months without an email (the
 * newest one before it arrives, or years before the oldest) use the expected day.
 * The closing day belongs to the ending cycle, in India.
 */
export function statementOptions(
  day: number | null, today: string, firstTxnDay?: string, closes: string[] = [],
): StatementPeriod[] {
  if (!validDay(today) || today < "0100-01-01") return [];
  const known = [...new Set(closes)].filter((d) => validDay(d) && d < today).sort();
  if (!known.length && !isStatementDay(day)) return [];
  const hasActivity = !!firstTxnDay && firstTxnDay >= "0100-01-01" && validDay(firstTxnDay);
  const start = hasActivity && firstTxnDay < today ? firstTxnDay : today;

  const dates = new Set(known);
  for (let offset = 0; ; offset--) {
    const month = closingDate(today.slice(0, 7), offset, 1).slice(0, 7);
    const expected = closingDate(month, 0, known.length ? expectedDay(known, month) : day!);
    // A known date within a fortnight is that month's real one, even across a month end.
    const isKnown = known.some((d) => Math.abs(Date.parse(d) - Date.parse(expected)) <= 15 * DAY_MS);
    if (expected < today && !isKnown) dates.add(expected);
    if (expected < start && [...dates].some((d) => d < start)) break;
  }

  const ends = [...dates].sort().reverse();
  const options = [{ value: "current", label: "Since last statement", from: followingDay(ends[0]), to: today }];
  if (!hasActivity) return options;
  const used = new Set<string>();
  for (let i = 0; i + 1 < ends.length && ends[i] >= firstTxnDay; i++) {
    const month = ends[i].slice(0, 7);
    options.push({
      value: used.has(month) ? ends[i] : month,
      label: monthLabel.format(new Date(ends[i])),
      from: followingDay(ends[i + 1]),
      to: ends[i],
    });
    used.add(month);
  }
  return options;
}
