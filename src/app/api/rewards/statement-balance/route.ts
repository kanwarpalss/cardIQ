import { NextResponse } from "next/server";
import { pointsLines, type PickFigure, type PointsLine } from "@/lib/balances/points-lines";
import { isStatementFile, POINTS_PROGRAM, readStatementPoints, statementGives, statementsOf, waitingStatements } from "@/lib/balances/statement-unlock";
import { mailboxOf, withMailbox } from "@/lib/gmail/mailbox";
import type { StatementCard } from "@/lib/statements/email-dates";
import { STATEMENT_MAIL_QUERY } from "@/lib/statements/email-dates";
import { bankOf } from "@/lib/statements/families";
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
    const now = new Date();
    const statements = cards.filter((c) => statementGives(c.product_key)).flatMap((c) => {
      const waiting = waitingStatements(cards, mails, c, newest.get(c.id)?.as_of ?? null, now);
      return waiting.length ? [{ card_id: c.id, closed_on: waiting.at(-1)!.closed_on, ...(waiting.length > 1 ? { count: waiting.length } : {}) }] : [];
    });
    return respond({ statements });
  } catch (e) {
    console.error("[statement balance]", e instanceof Error ? e.message : e);
    return respond({ error: "Couldn’t look for new statements." }, 503);
  }
}

/** How far back to search: past the saved balance, or the full two years without one. */
function searchDays(savedAsOf: string | null, now: Date): number {
  const age = savedAsOf ? Math.ceil((now.getTime() - Date.parse(savedAsOf)) / 86400000) + 40 : 730;
  return Math.min(730, Math.max(100, age));
}

/** Opens the newest statement with the password just typed and saves its points
 *  balance, or answers with its points lines when the person has to pick. The
 *  password is used here and nowhere else: never logged, stored or answered back. */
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
    const gives = card && statementGives(card.product_key);
    if (!card || !gives) return respond({ error: "This card’s statement doesn’t show a points balance." }, 400);
    const saved = newest.get(card.id) ?? null;
    if (gives === "earned" && !saved) return respond({ error: "Type this card’s balance first. Its statements only say what you earned." }, 409);
    const box = await mailboxOf(sb, user.id);
    if (!box) return respond({ error: "Connect Gmail in Cards, Settings first." }, 409);

    const now = new Date();
    const found = await withMailbox(box.open(), 45_000, async (source) => {
      const headers = await source.searchHeaders(STATEMENT_MAIL_QUERY.replace("newer_than:2y", `newer_than:${searchDays(saved?.as_of ?? null, now)}d`), { files: true });
      const mails = headers.map(({ id, from, subject, receivedAt, files }) => ({ id, from, subject, sentAt: receivedAt, files }));
      const wanted = gives === "earned" ? waitingStatements(cards, mails, card, saved!.as_of, now) : statementsOf(cards, mails, card.id).slice(-1);
      const out: { closed_on: string; files: Uint8Array[] }[] = [];
      for (const s of wanted) {
        const { attachments } = await source.fetchMessage(s.mail.id!);
        out.push({ closed_on: s.closed_on, files: await Promise.all(attachments.filter((a) => isStatementFile(card.product_key, a.filename)).map((a) => a.getBytes())) });
      }
      return out;
    });
    if (!found.some((s) => s.files.length)) return respond({ error: "No new statement for this card was found in your email." }, 404);

    const picks: PickFigure["statements"] = [];
    let opened = false;
    for (const { closed_on, files } of found) {
      const lines: PointsLine[] = [];
      for (const bytes of files) {
        const pdf = await openPdf(bytes, password);
        // Every month opens or none counts: one left out would make the total too low.
        if (!pdf && gives === "earned") return respond({ error: "That password didn’t open the statement." }, 422);
        if (!pdf) continue;
        opened = true;
        const rows = asRows(await extractLines(pdf));
        await pdf.destroy();
        if (gives !== "read") {
          lines.push(...pointsLines(rows));
          continue;
        }
        const points = readStatementPoints(card, rows);
        if (!points) continue;
        if (saved && saved.as_of > points.as_of) return respond({ ...saved, already: true });
        if (saved?.as_of !== points.as_of || saved.balance !== points.balance) {
          const { error } = await sb.from("reward_balances").insert({
            user_id: user.id, card_id: card.id, program: POINTS_PROGRAM[bankOf(card.product_key)],
            balance: points.balance, as_of: points.as_of, source: "parsed", notes: "From the statement you unlocked",
          });
          if (error) throw error;
        }
        return respond(points);
      }
      picks.push({ closed_on, lines });
    }
    if (!opened) return respond({ error: "That password didn’t open the statement." }, 422);
    if (gives === "read") return respond({ error: "The statement opened, but its points balance couldn’t be read. Type it in instead." }, 422);
    return respond({ pick: gives === "earned" ? "earned" : "balance", base: gives === "earned" ? saved : null, statements: picks } satisfies PickFigure);
  } catch (e) {
    console.error("[statement balance]", e instanceof Error ? e.message : (e as { message?: string })?.message ?? "failed");
    return respond({ error: "Couldn’t read the statement. Your saved balance is unchanged." }, 503);
  }
}
