import type { SupabaseClient } from "@supabase/supabase-js";
import type { CardYearTxn } from "./card-year-spend";
import { fetchAllPaginated, type PageResult } from "./paginate";
import { isMissingColumnError } from "./supabase/errors";

export const SPEND_CARD_COLUMNS = "id, product_key, nickname, last4, anniversary_date";
const TXN_COLUMNS = "card_last4, txn_at, txn_type, amount_inr, gmail_message_id";

/** Every transaction on these card numbers, with its billed amount and day where a statement gave one. */
export async function loadSpendTransactions(sb: SupabaseClient, userId: string, last4s: string[]) {
  const load = (columns: string) => fetchAllPaginated<CardYearTxn>((from, size) => {
    const page = sb.from("transactions").select(columns, from === 0 ? { count: "exact" } : undefined)
      .eq("user_id", userId).in("card_last4", last4s).order("id").range(from, from + size - 1);
    return page as unknown as Promise<PageResult<CardYearTxn>>;
  });
  const billed = await load(TXN_COLUMNS + ", statement_amount_inr, statement_txn_on");
  return billed.error && isMissingColumnError(billed.error, "statement_amount_inr") ? load(TXN_COLUMNS) : billed;
}
