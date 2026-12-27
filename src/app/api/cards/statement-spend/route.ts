import { NextResponse } from "next/server";
import { loadSpendTransactions, SPEND_CARD_COLUMNS } from "@/lib/card-spend-data";
import { spendAccounts } from "@/lib/card-year-spend";
import { decrypt } from "@/lib/crypto";
import { isStatementDay } from "@/lib/statement-periods";
import { cardStatementSpend } from "@/lib/statement-spend";
import { readStatementDates } from "@/lib/statements/email-dates";
import { statementMails } from "@/lib/statements/statement-mail";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 60;

const respond = (body: unknown, status = 200) => NextResponse.json(body, {
  status, headers: { "Cache-Control": "private, no-store" },
});

/** Spend per statement. `?day=<card id>:<1-31>` gives a closing day for a card no statement email names. */
export async function GET(req: Request) {
  const sb = await createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return respond({ error: "Sign in to see your statement spending." }, 401);

  const [cards, settings] = await Promise.all([
    sb.from("cards").select(SPEND_CARD_COLUMNS).eq("user_id", user.id).order("created_at").order("id"),
    sb.from("user_settings").select("gmail_user, gmail_app_password_encrypted").eq("user_id", user.id).maybeSingle(),
  ]);
  if (cards.error || settings.error) return respond({ error: "Couldn't load your cards. Please retry." }, 503);
  const owned = cards.data ?? [];
  const last4s = spendAccounts(owned).flatMap(account => account.last4s);
  if (!last4s.length) return respond({ accounts: [] });
  if (!settings.data?.gmail_user || !settings.data.gmail_app_password_encrypted) {
    return respond({ error: "Connect Gmail in Cards → Settings so cardIQ can read your statement dates." }, 409);
  }

  const typed = new Map<string, number>();
  for (const entry of new URL(req.url).searchParams.getAll("day")) {
    const [id, day] = entry.split(":");
    if (owned.some(card => card.id === id) && isStatementDay(Number(day))) typed.set(id, Number(day));
  }

  const mails = statementMails(settings.data.gmail_user, decrypt(settings.data.gmail_app_password_encrypted).replace(/\s+/g, ""))
    .catch(() => null); // Logged where it happened. Never read a failure as "no statement email".
  const [transactions, found] = await Promise.all([loadSpendTransactions(sb, user.id, last4s), mails]);
  if (transactions.error) return respond({ error: "Couldn't load your recorded spending. Please retry." }, 503);
  if (!found) return respond({ error: "Couldn't read statement dates from Gmail. Please retry." }, 503);
  return respond({ accounts: cardStatementSpend(owned, transactions.rows, readStatementDates(owned, found), typed) });
}
