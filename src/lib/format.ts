// Single home for money/number/date formatting (ARCH-04 — one source of truth).

export const fmtINR = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
export const fmtNum = (n: number) => Math.round(n).toLocaleString("en-IN");
/** To the paisa, for a bill or a charge someone will compare with the bank's: "₹1,200" or "₹426.50". */
export const fmtRupees = (n: number) =>
  `₹${n.toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
/** "7 Jan", from YYYY-MM-DD with or without a time after it. */
export const fmtShortDay = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** Convert a rupee amount to integer paise, including Indian comma grouping. */
export function parseRupees(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  let text = String(value).trim().replace(/^₹\s*/, "");
  if (/^\d{1,2}(?:,\d{2})*,\d{3}(?:\.\d{1,2})?$/.test(text)) text = text.replaceAll(",", "");
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(text)) return null;
  return Math.round(Number(text) * 100);
}

export const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export const fmtTxnDate = (at: string, timeZone?: string) =>
  new Date(at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "2-digit", timeZone });

/**
 * Whole days from today (local midnight) to the given YYYY-MM-DD. Negative = past.
 * `now` is injectable so expiry logic can be tested against fixed dates instead
 * of the wall clock — callers in the app omit it and get the real today.
 */
export function daysUntil(dateStr: string, now: Date = new Date()): number {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const target = new Date(dateStr + "T00:00:00");
  return Math.round((target.getTime() - today.getTime()) / 86_400_000);
}

/** "12 Mar 2027" — compact human date for chips and expiry lines. */
export function fmtDate(dateStr: string): string {
  const d = new Date(dateStr + "T00:00:00");
  if (isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

/**
 * Start of the card's CURRENT anniversary year — the window annual/quarterly
 * milestones reset on. Without a card anniversary_date, falls back to
 * calendar-year start (labeled as an approximation by the caller).
 */
export function anniversaryWindowStart(anniversaryDate: string | null, now: Date = new Date()): Date {
  if (!anniversaryDate) return new Date(now.getFullYear(), 0, 1);
  const anniv = new Date(anniversaryDate + "T00:00:00");
  const month = anniv.getMonth();
  const day = anniv.getDate();
  let start = new Date(now.getFullYear(), month, day);
  if (start.getTime() > now.getTime()) {
    start = new Date(now.getFullYear() - 1, month, day);
  }
  return start;
}
