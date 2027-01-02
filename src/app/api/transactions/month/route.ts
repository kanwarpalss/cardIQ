import { createClient } from "@/lib/supabase/server";
import { fetchAllPaginated } from "@/lib/paginate";
import { summarizeHomeSpend, type HomeSpend } from "@/lib/home-spend";
import { BILLED_COLUMNS, withBilledAmount } from "@/lib/billed-amount";

const MAX_MONTH_MS = 32 * 24 * 60 * 60 * 1000;
const failed = () => Response.json({ error: "Couldn't load this month's spending." }, { status: 500 });

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return Response.json({ error: "Please sign in again." }, { status: 401 });

  // Home has always used the browser's calendar month. Its start can be on
  // the previous UTC day, so take the exact instant and bound the query here.
  const monthStart = new URL(request.url).searchParams.get("start") ?? "";
  const start = Date.parse(monthStart);
  const now = new Date();
  if (!Number.isFinite(start) || new Date(start).toISOString() !== monthStart ||
      start > now.getTime() || now.getTime() - start > MAX_MONTH_MS) {
    return Response.json({ error: "Couldn't identify the current month." }, { status: 400 });
  }

  const [transactions, cards, settings] = await Promise.all([
    fetchAllPaginated(async (from, size) => supabase.from("transactions")
      .select(`card_last4, amount_inr, txn_type, ${BILLED_COLUMNS.join(", ")}` as "card_last4, amount_inr, txn_type, statement_amount_inr, statement_txn_on", from === 0 ? { count: "exact" } : undefined)
      .eq("user_id", user.id).gte("txn_at", monthStart).lte("txn_at", now.toISOString())
      .order("txn_at", { ascending: false }).order("id").range(from, from + size - 1)),
    supabase.from("cards").select("id, last4, nickname, product_key").eq("user_id", user.id).order("created_at").order("id"),
    supabase.from("user_settings").select("last_gmail_sync_at").eq("user_id", user.id).maybeSingle(),
  ]);
  const error = transactions.error ?? cards.error ?? settings.error;
  if (error) {
    console.error("[home/spend]", error.message);
    return failed();
  }

  const result: HomeSpend = {
    monthStart,
    month: summarizeHomeSpend(transactions.rows.map(withBilledAmount)),
    cards: cards.data ?? [],
    lastSync: settings.data?.last_gmail_sync_at ?? null,
  };
  return Response.json(result, { headers: { "Cache-Control": "private, no-store" } });
}
