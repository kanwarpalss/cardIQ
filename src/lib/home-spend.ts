export type HomeCard = { id: string; last4: string; nickname: string | null; product_key: string };

type SpendRow = {
  card_last4: string;
  amount_inr: number | string;
  txn_type: "debit" | "credit";
};

export function homeMonthStart(now = new Date()): string {
  return new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
}

export function summarizeHomeSpend(rows: readonly SpendRow[]) {
  let spend = 0;
  let refunds = 0;
  let count = 0;
  const perCard: Record<string, number> = Object.create(null);
  for (const row of rows) {
    const amount = Number(row.amount_inr);
    if (!Number.isFinite(amount) || amount < 0) continue;
    count++;
    if (row.txn_type === "debit") {
      spend += amount;
      perCard[row.card_last4] = (perCard[row.card_last4] ?? 0) + amount;
    } else if (row.txn_type === "credit") {
      refunds += amount;
    }
  }
  return { spend, refunds, count, perCard };
}

export type HomeSpend = {
  monthStart: string;
  month: ReturnType<typeof summarizeHomeSpend>;
  cards: HomeCard[];
  lastSync: string | null;
};
