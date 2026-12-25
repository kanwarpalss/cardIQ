import { validDay, istDay } from "./rewards/dates";
import { REISSUED_CARDS } from "./statements/reissued-cards";

export type SpendCard = {
  id: string;
  product_key: string;
  nickname: string | null;
  last4: string;
  anniversary_date: string | null;
};

export type CardYearTxn = {
  card_last4: string;
  txn_at: string;
  txn_type: "debit" | "credit";
  amount_inr: number | string;
  gmail_message_id: string;
  statement_amount_inr?: number | string | null;
  statement_txn_on?: string | null;
};

export type CardYearOverride = {
  card_id: string;
  year_start: string;
  year_end: string;
  purchases_inr: number;
  refunds_inr: number;
};

export type CardYear = {
  start: string;
  end: string;
  purchases: number;
  refunds: number;
  statementEntries: number;
  otherEntries: number;
  unpricedEntries: number;
  firstActivity: string | null;
  lastActivity: string | null;
  override: CardYearOverride | null;
};

export type CardYearAccount = {
  card: SpendCard;
  last4s: string[];
  years: CardYear[];
};

const INDIA_OFFSET = 330 * 60_000;
const DAY_MS = 86_400_000;
const DEFAULT_START = "2000-01-01";

export function yearStartFor(day: string, anniversary: string | null): string {
  const rule = anniversary && validDay(anniversary) ? anniversary : DEFAULT_START;
  const inYear = (year: number) => {
    const candidate = `${year}${rule.slice(4)}`;
    return validDay(candidate) ? candidate : `${year}-02-28`;
  };
  const year = Number(day.slice(0, 4));
  const boundary = inYear(year);
  return day >= boundary ? boundary : inYear(year - 1);
}

export function yearEndFor(start: string, anniversary: string | null) {
  const year = Number(start.slice(0, 4)) + 1;
  const next = yearStartFor(`${year}-12-31`, anniversary);
  return new Date(Date.parse(next) - DAY_MS).toISOString().slice(0, 10);
}

export function parseRupees(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  let text = String(value).trim().replace(/^₹\s*/, "");
  if (/^\d{1,2}(?:,\d{2})*,\d{3}(?:\.\d{1,2})?$/.test(text)) text = text.replaceAll(",", "");
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(text)) return null;
  return Math.round(Number(text) * 100);
}

/** Each known account appears just once, even if its old card remains registered. */
export function spendAccounts(cards: SpendCard[]) {
  const claimed = new Set<string>();
  return cards.flatMap(card => {
    if (claimed.has(card.last4)) return [];
    const chain = REISSUED_CARDS.find((last4s, index) =>
      (index === 1 ? card.product_key === "hdfc_infinia" : /^citi(?:_|$)/i.test(card.product_key)) &&
      last4s.some(last4 => last4 === card.last4));
    // A registered number belonging to a different product takes precedence.
    const last4s = (chain ? [...chain] : [card.last4]).filter(last4 =>
      !cards.some(other => other.last4 === last4 && other.product_key !== card.product_key));
    for (const last4 of last4s) claimed.add(last4);
    const registered = last4s.flatMap(last4 => cards.find(other => other.last4 === last4) ?? []).reverse();
    const primary = registered[0] ?? card;
    const anniversary = registered.find(other => other.anniversary_date && validDay(other.anniversary_date))?.anniversary_date;
    return [{ card: { ...primary, anniversary_date: anniversary ?? null }, last4s }];
  });
}

/** Billed amounts and dates take priority where there is statement evidence.
 * The underlying ledger fills gaps and an explicit year override takes priority in the view.
 */
export function cardYearSpend(
  cards: SpendCard[], transactions: CardYearTxn[], overrides: CardYearOverride[], now = new Date(),
): CardYearAccount[] {
  const today = istDay(now);
  const byCard = new Map<string, CardYearTxn[]>();
  for (const txn of transactions) {
    const list = byCard.get(txn.card_last4) ?? [];
    list.push(txn);
    byCard.set(txn.card_last4, list);
  }
  return spendAccounts(cards).map(({ card, last4s }) => {
    const years = new Map<string, CardYear>();
    function year(start: string): CardYear {
      let row = years.get(start);
      if (!row) {
        row = { start, end: yearEndFor(start, card.anniversary_date), purchases: 0, refunds: 0,
          statementEntries: 0, otherEntries: 0, unpricedEntries: 0, firstActivity: null, lastActivity: null, override: null };
        years.set(start, row);
      }
      return row;
    }
    const current = yearStartFor(today, card.anniversary_date);
    year(current);
    for (const txn of last4s.flatMap(last4 => byCard.get(last4) ?? [])) {
      const time = Date.parse(txn.txn_at);
      const billedDay = txn.statement_txn_on && validDay(txn.statement_txn_on) ? txn.statement_txn_on : null;
      const billedPaise = billedDay ? parseRupees(txn.statement_amount_inr) : null;
      const hasStatement = Boolean(billedPaise) || txn.gmail_message_id.startsWith("stmt:");
      if (!Number.isFinite(time) || (!hasStatement && time > now.getTime())) continue;
      const day = billedDay && billedPaise ? billedDay : new Date(time + INDIA_OFFSET).toISOString().slice(0, 10);
      if (day > today) continue;
      const row = year(yearStartFor(day, card.anniversary_date));
      row.firstActivity = row.firstActivity && row.firstActivity < day ? row.firstActivity : day;
      row.lastActivity = row.lastActivity && row.lastActivity > day ? row.lastActivity : day;
      const paise = billedPaise || parseRupees(txn.amount_inr);
      if (!paise) { row.unpricedEntries++; continue; }
      if (txn.txn_type === "debit") row.purchases += paise;
      else row.refunds += paise;
      if (hasStatement) row.statementEntries++;
      else row.otherEntries++;
    }
    for (const override of overrides) {
      if (override.card_id !== card.id || !validDay(override.year_start) || override.year_start > today ||
          yearStartFor(override.year_start, card.anniversary_date) !== override.year_start ||
          yearEndFor(override.year_start, card.anniversary_date) !== override.year_end) continue;
      year(override.year_start).override = override;
    }
    const first = [...years.keys()].sort()[0];
    for (let yearNumber = Number(first.slice(0, 4)) + 1; yearNumber < Number(current.slice(0, 4)); yearNumber++) {
      year(yearStartFor(`${yearNumber}-12-31`, card.anniversary_date));
    }
    return { card, last4s, years: [...years.values()].sort((a, b) => b.start.localeCompare(a.start))
      .map(row => ({ ...row, purchases: row.purchases / 100, refunds: row.refunds / 100 })) };
  });
}
