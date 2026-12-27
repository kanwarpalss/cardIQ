import { spendAccounts, spendEntries, type CardYearTxn, type SpendCard } from "./card-year-spend";
import { istDay } from "./rewards/dates";
import { statementOptions, type StatementPeriod } from "./statement-periods";
import type { StatementDates } from "./statements/email-dates";

export type StatementMonth = StatementPeriod & {
  purchases: number;
  refunds: number;
  statementEntries: number;
  otherEntries: number;
  unpricedEntries: number;
};

export type StatementAccount = {
  card: SpendCard;
  last4s: string[];
  /** Where the closing dates came from. Null means nothing states them, so the person is asked. */
  source: "email" | "typed" | null;
  suggestedDay: number | null;
  periods: StatementMonth[];
};

/** Purchases and refunds per statement, using the same amounts and days as card years. */
export function cardStatementSpend(
  cards: SpendCard[], transactions: CardYearTxn[], dates: ReadonlyMap<string, StatementDates>,
  typedDays: ReadonlyMap<string, number>, now = new Date(),
): StatementAccount[] {
  return spendAccounts(cards).map(({ card, last4s }) => {
    const found = cards.filter(other => last4s.includes(other.last4)).flatMap(other => dates.get(other.id) ?? []);
    const closes = found.flatMap(entry => entry.closes);
    const typed = typedDays.get(card.id) ?? null;
    const entries = spendEntries(transactions.filter(txn => last4s.includes(txn.card_last4)), now);
    const first = entries.reduce<string | undefined>((day, entry) => (day && day < entry.day ? day : entry.day), undefined);
    const periods = statementOptions(typed, istDay(now), first, closes).map(period => {
      const month: StatementMonth = { ...period, purchases: 0, refunds: 0, statementEntries: 0, otherEntries: 0, unpricedEntries: 0 };
      for (const { day, paise, refund, statement } of entries) {
        if (day < period.from || day > period.to) continue;
        if (!paise) { month.unpricedEntries++; continue; }
        if (refund) month.refunds += paise;
        else month.purchases += paise;
        if (statement) month.statementEntries++;
        else month.otherEntries++;
      }
      return { ...month, purchases: month.purchases / 100, refunds: month.refunds / 100 };
    });
    return {
      card, last4s, periods,
      source: closes.length ? "email" : periods.length ? "typed" : null,
      suggestedDay: found.find(entry => entry.suggestedDay !== null)?.suggestedDay ?? null,
    };
  });
}
