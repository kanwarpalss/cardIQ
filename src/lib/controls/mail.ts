// Bills, bill payments and points moves, read from the emails that announce them.
// cardIQ's ledger holds none of these: paying a bill isn't spending, and points
// aren't rupees. Wordings checked against two months of real mail (1 Jan 2027).
//
// A mail whose subject says it is one of these but whose body can't be read is
// returned as "unread", never skipped: a bill that silently fails to parse would
// look exactly like a month with no bill.

import { senderAddress } from "../rewards/readers";
import { istDay, validDay } from "../rewards/dates";

export type Bill = { kind: "bill"; id: string; bank: string; last4: string; total: number; dueOn: string; billedOn: string | null };
export type Payment = { kind: "payment"; id: string; source: string; last4: string; amount: number; on: string };
export type Redemption = { kind: "redemption"; id: string; ref: string; account: string; points: number; left: number; at: string };
export type Conversion = { kind: "conversion"; id: string; ref: string; program: string; status: "started" | "done" | "failed"; at: string };
export type Fact = Bill | Payment | Redemption | Conversion;
export type ControlMail = { id: string; from: string; subject: string; body: string; receivedAt: string };

const SENDERS = ["protect@cred.club", "hsbc@hsbc.bank.in", "credit_cards@icici.bank.in", "transactionalert@indusind.com", "edgerewards@axis.bank.in", "travel.edge@axis.bank.in"];

/** Gmail search for all of them. */
export const controlQuery = (days: number) =>
  `newer_than:${days}d {${SENDERS.map((s) => `from:${s}`).join(" ")}} subject:{bill statement payment redeemed conversion}`;

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** "January 07, 2027", "07-JAN-2027" or "07/01/2027" → "2027-01-07"; null for a day that doesn't exist. */
export function readDay(raw: string): string | null {
  const m = /^([A-Za-z]+) (\d{1,2}), (\d{4})$/.exec(raw);
  const d = m ? [m[2], m[1], m[3]] : /^(\d{1,2})[-/]([A-Za-z]+|\d{1,2})[-/](\d{4})$/.exec(raw)?.slice(1);
  if (!d) return null;
  const month = /^\d/.test(d[1]) ? Number(d[1]) : MONTHS.indexOf(d[1].slice(0, 3).toLowerCase()) + 1;
  const iso = `${d[2]}-${String(month).padStart(2, "0")}-${d[0].padStart(2, "0")}`;
  return month && validDay(iso) ? iso : null;
}

const money = (raw: string): number | null => {
  const n = Number(raw.replace(/,/g, ""));
  return /^[\d,]+(?:\.\d{1,2})?$/.test(raw) && Number.isFinite(n) ? n : null;
};

const M = "([\\d,]+(?:\\.\\d{1,2})?)";
const CRED_BILL = new RegExp(`([A-Za-z]+) Bank •••• (\\d{4}) bill summary total amount due (-?\\s*₹\\s*-?)\\s*${M} .{0,80}?due date ([A-Za-z]+ \\d{1,2}, \\d{4}) bill generated on ([A-Za-z]+ \\d{1,2}, \\d{4})`);
const CRED_PAID = new RegExp(`•••• (\\d{4}) payment details amount paid ₹\\s*${M} payment date ([A-Za-z]+ \\d{1,2}, \\d{4})`);
const HSBC_DUE = new RegExp(`HSBC Credit Card ending with (\\d{4}) by (\\d{1,2}-[A-Za-z]{3}-\\d{4})\\W+Total amount due: INR ${M}`);
const HSBC_PAID = new RegExp(`payment of INR ${M} for your HSBC Credit Card ending (\\d{4}) was successfully posted to your card account on (\\d{1,2}-[A-Za-z]{3}-\\d{4})`);
const ICICI_PAID = new RegExp(`received payment of INR ${M} on your ICICI Bank Credit Card account \\d{4} X{4} X{4} (\\d{4}) on (\\d{1,2}-[A-Za-z]{3}-\\d{4})`);
const INDUSIND_PAID = new RegExp(`Payment of INR ${M} towards your IndusInd Bank Credit Card ending (\\d{4})\\. Your payment is credited to your Credit Card account on (\\d{2}/\\d{2}/\\d{4})`);
const REDEEMED = /Customer ID X*(\d{4})\b.*?Total Points Balance (\w+) \/ \w+ .{1,40}? (\d{2})-(\d{2})-(\d{4}) (\d{2}:\d{2}:\d{2}) ([\d,]+)(?:\.\d+)? ([\d,]+)(?:\.\d+)?/;
const CONVERSION = /partner program (.{2,60}?) on Axis Bank Travel EDGE.*?Conversion Reference No\. (\w+)/;

/** One mail's fact, null when it is some other kind of mail, or "unread". */
export function readControlMail(mail: ControlMail): Fact | null | "unread" {
  const sender = senderAddress(mail.from);
  const body = mail.body.replace(/\s+/g, " ");
  const { id } = mail, subject = mail.subject.replace(/\s+/g, " ").trim();
  const day = istDay(new Date(mail.receivedAt));
  const paid = (m: RegExpExecArray | null, card: number, amount: number, on: number): Fact | "unread" => {
    const value = m && money(m[amount]), when = m && readDay(m[on]);
    return m && value && when ? { kind: "payment", id, source: sender!, last4: m[card], amount: value, on: when } : "unread";
  };
  const due = (bank: string, last4: string, total: number | null, dueOn: string | null, billedOn: string | null): Fact | "unread" =>
    // A due date far from the mail's own day means the wrong number was read.
    total !== null && dueOn && Math.abs(Date.parse(dueOn) - Date.parse(day)) < 60 * 86400000 ? { kind: "bill", id, bank, last4, total, dueOn, billedOn } : "unread";

  if (sender === "protect@cred.club") {
    if (/bill payment was successful/i.test(subject)) return paid(CRED_PAID.exec(body), 1, 2, 3);
    if (!/^(?:Important ?: ?)?New (?:smart statement|bill|statement) for your/i.test(subject)) return null;
    const m = CRED_BILL.exec(body);
    if (!m) return "unread";
    const total = money(m[4]);
    return due(m[1], m[2], total !== null && m[3].includes("-") ? -total : total, readDay(m[5]), readDay(m[6]));
  }
  if (sender === "hsbc@hsbc.bank.in") {
    if (/payment posted/i.test(subject)) return paid(HSBC_PAID.exec(body), 2, 1, 3);
    if (!/payment due/i.test(subject)) return null;
    const m = HSBC_DUE.exec(body);
    return m ? due("HSBC", m[1], money(m[3]), readDay(m[2]), null) : "unread";
  }
  if (sender === "credit_cards@icici.bank.in") return /payment received/i.test(subject) ? paid(ICICI_PAID.exec(body), 2, 1, 3) : null;
  if (sender === "transactionalert@indusind.com") return /payment confirmation/i.test(subject) ? paid(INDUSIND_PAID.exec(body), 2, 1, 3) : null;
  if (sender === "edgerewards@axis.bank.in") {
    if (!/redeemed/i.test(subject)) return null;
    const m = REDEEMED.exec(body);
    const at = m ? new Date(`${m[5]}-${m[4]}-${m[3]}T${m[6]}+05:30`) : null;
    return m && at && Number.isFinite(at.getTime()) ? { kind: "redemption", id, account: m[1], ref: m[2], at: at.toISOString(), points: money(m[7])!, left: money(m[8])! } : "unread";
  }
  if (sender === "travel.edge@axis.bank.in") {
    // Axis has only been seen to send "Initiated" and "Successful". The failure words are a guess, kept wide.
    const failed = /fail|unsuccess|not success|reject|declin|cancel/i.test(subject);
    if (!/^conversion/i.test(subject) && !(failed && /conversion/i.test(subject))) return null;
    const m = CONVERSION.exec(body);
    return m ? { kind: "conversion", id, program: m[1].trim(), ref: m[2], status: failed ? "failed" : /success/i.test(subject) ? "done" : "started", at: mail.receivedAt } : "unread";
  }
  return null;
}

/**
 * Where a shop says a refund is going. Amazon spells it out: "GC" is its own gift
 * balance, which no card will ever show. Anyone who doesn't say gets one line for
 * the whole amount on an unknown card.
 */
export function refundToCards(body: string, total: number): { last4: string | null; amount: number }[] {
  const split = /refund is being credited as follows:(.*?)(?:If you paid|$)/i.exec(body.replace(/\s+/g, " "))?.[1];
  if (split === undefined) return [{ last4: null, amount: total }];
  return [...split.matchAll(/\[ending with (\d{4})\]:\s*₹\s*([\d,]+(?:\.\d{1,2})?)/gi)].flatMap((m) => {
    const amount = money(m[2]);
    return amount ? [{ last4: m[1], amount }] : [];
  });
}

/**
 * A bank and CRED both confirm one payment. Two from the same sender are two payments.
 * The bank's email dates it the same day or a few days later; a day earlier is allowed for
 * clocks. Counting one payment twice could hide an unpaid bill, so the rest stays generous.
 */
export function mergePayments(payments: Payment[]): Payment[] {
  const own = payments.filter((p) => p.source === "protect@cred.club");
  const used = new Set<string>();
  const banks = payments.filter((p) => p.source !== "protect@cred.club").filter((p) => {
    const twin = own.find((o) => !used.has(o.id) && o.last4 === p.last4 && Math.abs(o.amount - p.amount) < 0.005 && Date.parse(p.on) - Date.parse(o.on) >= -86400000 && Date.parse(p.on) - Date.parse(o.on) <= 4 * 86400000);
    if (twin) used.add(twin.id);
    return !twin;
  });
  return [...own, ...banks].sort((a, b) => a.on.localeCompare(b.on));
}
