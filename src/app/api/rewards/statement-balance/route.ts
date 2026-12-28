import { NextResponse } from "next/server";
import { newerThanSaved, newestStatement, POINTS_PROGRAM, readStatementPoints, statementHasPoints } from "@/lib/balances/statement-unlock";
import { mailboxOf, withMailbox } from "@/lib/gmail/mailbox";
import type { StatementCard } from "@/lib/statements/email-dates";
import { STATEMENT_MAIL_QUERY } from "@/lib/statements/email-dates";
import { asRows, extractLines, openPdf } from "@/lib/statements/pdf-rows";
import { statementMails } from "@/lib/statements/statement-mail";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 60;

const respond = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

type Db = Awaited<ReturnType<typeof createClient>>;

async function cardsAndBalances(sb: Db, uid: string) {
  const [cards, balances] = await Promise.all([
    sb.from("cards").select("id, product_key, last4").eq("user_id", uid),
    sb.from("reward_balances").select("card_id, balance, as_of").eq("user_id", uid).order("as_of", { ascending: false }).order("created_at", { ascending: false }),
  ]);
  if (cards.error) throw cards.error;
  if (balances.error) throw balances.error;
  const newest = new Map<string, { balance: number; as_of: string }>();
  for (const b of balances.data) if (!newest.has(b.card_id)) newest.set(b.card_id, { balance: Number(b.balance), as_of: b.as_of });
  return { cards: cards.data as StatementCard[], newest };
}

/** Cards with a statement newer than the saved balance, waiting to be unlocked. */
export async function GET() {
  const sb = await createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return respond({ error: "Sign in to see your statements." }, 401);
  try {
    const box = await mailboxOf(sb, user.id);
    if (!box) return respond({ statements: [] });
    const [{ cards, newest }, mails] = await Promise.all([cardsAndBalances(sb, user.id), statementMails(box.user, box.pass)]);
    const statements = cards.filter((c) => statementHasPoints(c.product_key)).flatMap((c) => {
      const s = newestStatement(cards, mails, c.id);
      return s && newerThanSaved(s.closed_on, newest.get(c.id)?.as_of ?? null) ? [{ card_id: c.id, closed_on: s.closed_on }] : [];
    });
    return respond({ statements });
  } catch (e) {
    console.error("[statement balance]", e instanceof Error ? e.message : e);
    return respond({ error: "Couldn’t look for new statements." }, 503);
  }
}

/** Opens the newest statement with the password just typed and saves its points
 *  balance. The password is used here and nowhere else: never logged or stored. */
export async function POST(req: Request) {
  const sb = await createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return respond({ error: "Sign in to update your balance." }, 401);
  const body = await req.json().catch(() => null) as { card_id?: unknown; password?: unknown } | null;
  const password = typeof body?.password === "string" ? body.password : "";
  if (!password || password.length > 100) return respond({ error: "Type the statement’s password." }, 400);

  try {
    const { cards, newest } = await cardsAndBalances(sb, user.id);
    const card = cards.find((c) => c.id === body?.card_id);
    if (!card || !statementHasPoints(card.product_key)) return respond({ error: "This card’s statement doesn’t show a points balance." }, 400);
    const box = await mailboxOf(sb, user.id);
    if (!box) return respond({ error: "Connect Gmail in Cards, Settings first." }, 409);

    const files = await withMailbox(box.open(), 45_000, async (source) => {
      const headers = await source.searchHeaders(STATEMENT_MAIL_QUERY.replace("newer_than:2y", "newer_than:100d"), { files: true });
      const found = newestStatement(cards, headers.map(({ id, from, subject, receivedAt, files }) => ({ id, from, subject, sentAt: receivedAt, files })), card.id);
      if (!found?.mail.id) return [];
      return Promise.all((await source.fetchMessage(found.mail.id)).attachments.map((a) => a.getBytes()));
    });
    if (!files.length) return respond({ error: "No statement for this card was found in your email." }, 404);

    let opened = false;
    for (const bytes of files) {
      const pdf = await openPdf(bytes, password);
      if (!pdf) continue;
      opened = true;
      const rows = asRows(await extractLines(pdf));
      await pdf.destroy();
      const points = readStatementPoints(card, rows);
      if (!points) continue;
      const saved = newest.get(card.id);
      if (saved && saved.as_of > points.as_of) return respond({ ...saved, already: true });
      if (saved?.as_of !== points.as_of || saved.balance !== points.balance) {
        const { error } = await sb.from("reward_balances").insert({
          user_id: user.id, card_id: card.id, program: POINTS_PROGRAM[card.product_key.split("_")[0]],
          balance: points.balance, as_of: points.as_of, source: "parsed", notes: "From the statement you unlocked",
        });
        if (error) throw error;
      }
      return respond(points);
    }
    return opened
      ? respond({ error: "The statement opened, but its points balance couldn’t be read. Type it in instead." }, 422)
      : respond({ error: "That password didn’t open the statement." }, 422);
  } catch (e) {
    console.error("[statement balance]", e instanceof Error ? e.message : (e as { message?: string })?.message ?? "failed");
    return respond({ error: "Couldn’t read the statement. Your saved balance is unchanged." }, 503);
  }
}
