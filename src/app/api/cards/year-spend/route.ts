import { NextResponse } from "next/server";
import { cardYearSpend, parseRupees, spendAccounts, yearEndFor, yearStartFor, type CardYearTxn } from "@/lib/card-year-spend";
import { fetchAllPaginated, type PageResult } from "@/lib/paginate";
import { istDay, validDay } from "@/lib/rewards/dates";
import { createClient } from "@/lib/supabase/server";
import { isMissingColumnError, isMissingTableError } from "@/lib/supabase/errors";

const CARD_COLUMNS = "id, product_key, nickname, last4, anniversary_date";
const TXN_COLUMNS = "card_last4, txn_at, txn_type, amount_inr, gmail_message_id";
const OVERRIDE_COLUMNS = "card_id, year_start, year_end, purchases_inr, refunds_inr";
const respond = (body: unknown, status = 200) => NextResponse.json(body, {
  status, headers: { "Cache-Control": "private, no-store" },
});

export async function GET() {
  const sb = await createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return respond({ error: "Sign in to see your card spending." }, 401);

  const [cards, adjustments] = await Promise.all([
    sb.from("cards").select(CARD_COLUMNS).eq("user_id", user.id).order("created_at").order("id"),
    sb.from("card_year_overrides").select(OVERRIDE_COLUMNS).eq("user_id", user.id),
  ]);
  const editsAvailable = !isMissingTableError(adjustments.error);
  if (cards.error || (adjustments.error && editsAvailable)) {
    return respond({ error: "Couldn't load card years. Please retry." }, 503);
  }
  const inputCards = cards.data ?? [];
  const last4s = spendAccounts(inputCards).flatMap(account => account.last4s);
  if (!last4s.length) return respond({ accounts: [], editsAvailable });

  const fetchTransactions = (columns: string) => fetchAllPaginated<CardYearTxn>((from, size) => {
    const page = sb.from("transactions").select(columns, from === 0 ? { count: "exact" } : undefined)
      .eq("user_id", user.id).in("card_last4", last4s).order("id").range(from, from + size - 1);
    return page as unknown as Promise<PageResult<CardYearTxn>>;
  });
  let transactions = await fetchTransactions(TXN_COLUMNS + ", statement_amount_inr, statement_txn_on");
  if (transactions.error && isMissingColumnError(transactions.error, "statement_amount_inr")) {
    transactions = await fetchTransactions(TXN_COLUMNS);
  }
  if (transactions.error) return respond({ error: "Couldn't load your recorded spending. Please retry." }, 503);
  return respond({ accounts: cardYearSpend(inputCards, transactions.rows, adjustments.data ?? []), editsAvailable });
}

export async function PATCH(req: Request) {
  const sb = await createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return respond({ error: "Sign in to edit your card spending." }, 401);

  const body = await req.json().catch(() => null);
  if (!body || typeof body.cardId !== "string" || !/^[\da-f-]{36}$/i.test(body.cardId)) {
    return respond({ error: "Choose a card to edit." }, 400);
  }
  const { data: cards, error } = await sb.from("cards").select(CARD_COLUMNS).eq("user_id", user.id);
  if (error) return respond({ error: "Couldn't check your card. Please retry." }, 503);
  const account = spendAccounts(cards ?? []).find(row => row.card.id === body.cardId);
  if (!account) return respond({ error: "That card is unavailable. Refresh and try again." }, 404);
  const { card } = account;

  if (body.action === "start") {
    const anniversary = body.anniversary;
    if (anniversary !== null && (typeof anniversary !== "string" || !anniversary.startsWith("2000-") || !validDay(anniversary))) {
      return respond({ error: "Choose a valid month and day." }, 400);
    }
    // Clear an old reissued card's setting too, so it can't revive a removed date.
    const ids = (cards ?? []).filter(other => account.last4s.includes(other.last4)).map(other => other.id);
    const change = await sb.from("cards").update({ anniversary_date: anniversary })
      .eq("user_id", user.id).in("id", ids);
    return change.error ? respond({ error: "Couldn't save the card year start. Please retry." }, 503) : respond({ ok: true });
  }
  if (body.action !== "override" && body.action !== "reset") {
    return respond({ error: "Choose how to edit this card year." }, 400);
  }
  const start = body.start;
  if (typeof start !== "string" || !validDay(start) || start < "1900-01-01" || start > istDay(new Date()) ||
      yearStartFor(start, card.anniversary_date) !== start || body.end !== yearEndFor(start, card.anniversary_date)) {
    return respond({ error: "This card year changed. Refresh and try again." }, 409);
  }
  if (body.action === "reset") {
    const reset = await sb.from("card_year_overrides").delete()
      .eq("user_id", user.id).eq("card_id", card.id).eq("year_start", start).eq("year_end", body.end);
    return reset.error ? respond({ error: "Couldn't restore the recorded total. Please retry." }, 503) : respond({ ok: true });
  }
  const purchases = parseRupees(body.purchases);
  const refunds = parseRupees(body.refunds);
  if (purchases === null || refunds === null) {
    return respond({ error: "Enter purchases and refunds in rupees, using up to two decimal places." }, 400);
  }
  const saved = await sb.from("card_year_overrides").upsert({
    user_id: user.id, card_id: card.id, year_start: start, year_end: body.end,
    purchases_inr: purchases / 100, refunds_inr: refunds / 100,
  }, { onConflict: "card_id,year_start,year_end" });
  return saved.error ? respond({ error: "Couldn't save the spending total. Please retry." }, 503) : respond({ ok: true });
}
