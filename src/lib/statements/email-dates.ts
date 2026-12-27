// When does each card's statement close? Read from the statement emails
// themselves, so nobody has to type it in.
//
// Only the sender, subject, sent time and file names are used. The PDFs are
// locked and stay unopened. What each bank states (checked on two years of mail):
//   HDFC   the exact date, in the file name      1234XXXXXXXXXX02_15-12-2026_1.pdf
//   ICICI  the exact period, in the subject      "...period  November 19 2026 to December 18 2026"
//   HSBC   the exact date, in the file name      20261022.pdf
//   Axis   only the month, in the subject        "...ending XX01 - December 2026"
//          Axis sends it the day after closing, occasionally two days after, so the
//          closing day is the usual sent day minus one. Two unlocked PDFs agree.
// HSBC also sends a "Statement Ready" notice that names no card. That is only
// good enough to suggest a day, never to assume one.

import { istDay, validDay } from "../rewards/dates";

export type StatementMail = { /** Gmail's message id. */ id?: string; from: string; subject: string; sentAt: string | null; files: string[] };
export type StatementCard = { id: string; product_key: string; last4: string };
export type StatementDates = {
  /** Closing dates, YYYY-MM-DD, oldest first. Empty when no email names this card. */
  closes: string[];
  /** A day worth offering when there are none. The person still has to confirm it. */
  suggestedDay: number | null;
};

const SENDERS = {
  hdfc: ["emailstatements.cards@hdfcbank.net", "emailstatements.cards@hdfcbank.bank.in", "emailstatements.cc@hdfcbank.net"],
  icici: ["credit_cards@icicibank.com", "credit_cards@icici.bank.in"],
  axis: ["cc.statements@axisbank.com", "cc.statements@axis.bank.in"],
  hsbc: ["creditcardstatement@mail.hsbc.co.in", "creditcardstatement@mail.hsbc.bank.in"],
  hsbcNotice: ["campaign@mail.hsbc.co.in", "campaign@mail.hsbc.bank.in"],
};

/** An Axis statement email's card ending ("01") and month ("December 2026"), or null. */
export function axisStatement(mail: StatementMail): { ending: string; month: string } | null {
  if (!SENDERS.axis.some((s) => mail.from.toLowerCase().includes(s))) return null;
  const m = /ending XX(\d{2})\s*-\s*([A-Z][a-z]+ \d{4})/.exec(mail.subject);
  return m ? { ending: m[1], month: m[2] } : null;
}

/** Gmail search for every email read here. Two years; older cycles repeat the oldest day found. */
export const STATEMENT_MAIL_QUERY =
  `newer_than:2y subject:statement {${Object.values(SENDERS).flat().map((s) => `from:${s}`).join(" ")}}`;

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const pad = (n: number) => String(n).padStart(2, "0");
const monthNumber = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
const real = (year: string, month: string | number, day: string | number) => {
  const iso = `${year}-${pad(Number(month))}-${pad(Number(day))}`;
  return validDay(iso) ? iso : null;
};

function dayBeforeSent(sentAt: string | null): string | null {
  const t = sentAt ? Date.parse(sentAt) : NaN;
  return Number.isFinite(t) ? istDay(new Date(t - 86_400_000)) : null;
}

/** The commonest day. On a tie the earlier one, because a delay only ever makes it later. */
function usualDay(days: number[]): number | null {
  const counts = new Map<number, number>();
  for (const d of days) counts.set(d, (counts.get(d) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? null;
}

/**
 * The saved card an email is about. The digits decide. If they match nothing (a
 * replaced card keeps its account but not its number), the product name does, but
 * only when one saved card has that product.
 */
function cardFor(cards: StatementCard[], bank: string, digits: string | null, text: string): StatementCard | null {
  const own = cards.filter((c) => c.product_key.startsWith(`${bank}_`));
  const byDigits = digits ? own.filter((c) => c.last4.endsWith(digits)) : [];
  if (byDigits.length === 1) return byDigits[0];
  const squash = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");
  const byProduct = own.filter((c) => squash(text).includes(squash(c.product_key.slice(bank.length))));
  return byProduct.length === 1 ? byProduct[0] : null;
}

export function readStatementDates(cards: StatementCard[], mails: StatementMail[]): Map<string, StatementDates> {
  const closes = new Map<string, Set<string>>(cards.map((c) => [c.id, new Set<string>()]));
  const axis = new Map<string, { month: string; before: string | null }[]>();
  const hsbcNotices: number[] = [];

  for (const mail of mails) {
    const from = (/[^\s<>]+@[^\s<>]+/.exec(mail.from)?.[0] ?? "").toLowerCase();
    const bank = (Object.keys(SENDERS) as (keyof typeof SENDERS)[]).find((b) => SENDERS[b].includes(from));
    const add = (card: StatementCard | null, close: string | null) => {
      if (card && close) closes.get(card.id)!.add(close);
    };

    if (bank === "hdfc") {
      for (const file of mail.files) {
        const m = /^\d{4}X+(\d{2})_(\d{2})-(\d{2})-(\d{4})(?:_\d+)?\.pdf$/i.exec(file);
        if (m) add(cardFor(cards, "hdfc", m[1], mail.subject), real(m[4], m[3], m[2]));
      }
    } else if (bank === "icici") {
      const end = /\bperiod\s+[A-Za-z]+\s+\d{1,2},?\s+\d{4}\s+to\s+([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})/i.exec(mail.subject);
      const file = mail.files.find((f) => /^\d{4}X+\d{4}_/i.test(f)) ?? "";
      const digits = /^\d{4}X+(\d{4})_/i.exec(file)?.[1] ?? null;
      if (end) add(cardFor(cards, "icici", digits, file), real(end[3], monthNumber(end[1]), end[2]));
    } else if (bank === "hsbc") {
      for (const file of mail.files) {
        const m = /^(20\d{2})(\d{2})(\d{2})\.pdf$/i.exec(file);
        if (m) add(cardFor(cards, "hsbc", null, mail.subject), real(m[1], m[2], m[3]));
      }
    } else if (bank === "axis") {
      const m = /\bending\s+X*(\d{2,4})\s*-\s*([A-Za-z]+)\s+(\d{4})/i.exec(mail.subject);
      const card = m && cardFor(cards, "axis", m[1], mail.subject);
      const month = m && monthNumber(m[2]);
      if (card && month) {
        axis.set(card.id, [...(axis.get(card.id) ?? []), { month: `${m[3]}-${pad(month)}`, before: dayBeforeSent(mail.sentAt) }]);
      }
    } else if (bank === "hsbcNotice" && /statement ready/i.test(mail.subject)) {
      const before = dayBeforeSent(mail.sentAt);
      if (before) hsbcNotices.push(Number(before.slice(8)));
    }
  }

  for (const [id, seen] of axis) {
    const day = usualDay(seen.flatMap((s) => (s.before?.startsWith(s.month) ? [Number(s.before.slice(8))] : [])));
    if (day === null) continue;
    for (const { month } of seen) {
      const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
      closes.get(id)!.add(`${month}-${pad(Math.min(day, last))}`);
    }
  }

  const hsbcDay = usualDay(hsbcNotices);
  return new Map(cards.map((card) => {
    const found = [...closes.get(card.id)!].sort();
    return [card.id, {
      closes: found,
      suggestedDay: !found.length && card.product_key.startsWith("hsbc_") ? hsbcDay : null,
    }];
  }));
}
