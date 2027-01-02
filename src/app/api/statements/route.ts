// Cards → Statements. GET says what is worth a look and what each checked statement
// changed; GET ?part=waiting asks the mailbox which statements nobody has unlocked.
// POST opens one bank's statements with the password just typed and brings cardIQ in line.
//
// The password is used in memory for that one request: never logged, stored or answered back.

import { NextResponse } from "next/server";
import { FROM_STATEMENT, loadControls, statementFindings } from "@/lib/controls/run";
import { mailboxOf, withMailbox } from "@/lib/gmail/mailbox";
import { fetchAllPaginated } from "@/lib/paginate";
import { reissuedCards } from "@/lib/private-details";
import { rewardsAdminClient } from "@/lib/rewards/runtime";
import { CHECKED_SINCE, loadStatementChecks, saveStatementChecks, statementRowIds, waitingStatements } from "@/lib/statements/checks";
import { banksToCheck, checkedStatements, worthALook, type DeskCard } from "@/lib/statements/desk";
import { bankName, familyOf, statementQuery } from "@/lib/statements/families";
import { addMissing, billedUpdates, compareStatements, noteBilled, type ReadStatement } from "@/lib/statements/ledger";
import { passwordTries, readStatementMail } from "@/lib/statements/open";
import { recentCardStatementMails } from "@/lib/statements/statement-mail";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 120;

/** Each takes a second or two to fetch. Any more wait for the next press. */
const MOST_AT_ONCE = 6;

const respond = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const why = (e: unknown) => (e instanceof Error ? e.message : (e as { message?: string })?.message ?? "failed");
type Db = Awaited<ReturnType<typeof createClient>>;

async function cardsOf(sb: Db, uid: string): Promise<DeskCard[]> {
  const { data, error } = await sb.from("cards").select("last4, product_key, nickname").eq("user_id", uid);
  if (error) throw error;
  return (data ?? []) as DeskCard[];
}

export async function GET(req: Request) {
  const sb = await createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return respond({ error: "Sign in to see your statements." }, 401);
  return new URL(req.url).searchParams.get("part") === "waiting" ? waitingPart(sb, user.id) : savedPart(sb, user.id);
}

async function waitingPart(sb: Db, uid: string) {
  try {
    const box = await mailboxOf(sb, uid);
    if (!box) return respond({ error: "Connect Gmail in Cards, Settings, so cardIQ can find your statements." }, 409);
    const [mails, checks, rowIds, cards] = await Promise.all([
      recentCardStatementMails(box.user, box.pass), loadStatementChecks(rewardsAdminClient(), uid), statementRowIds(sb, uid), cardsOf(sb, uid),
    ]);
    return respond({ banks: banksToCheck(waitingStatements(mails, checks, rowIds), cards, reissuedCards()) });
  } catch (e) {
    console.error("[statements] waiting:", why(e));
    return respond({ error: "Couldn’t look for new statements in Gmail." }, 503);
  }
}

async function savedPart(sb: Db, uid: string) {
  type Row = Parameters<typeof checkedStatements>[1][number];
  try {
    const admin = rewardsAdminClient();
    const [controls, checks, cards, rows] = await Promise.all([
      loadControls(admin, uid), loadStatementChecks(admin, uid), cardsOf(sb, uid),
      fetchAllPaginated<Row>(async (from, size) => sb.from("transactions")
        .select("id, gmail_message_id, txn_at, merchant, amount_inr, txn_type", from === 0 ? { count: "exact" } : undefined)
        // A statement lists charges from the month or two before it was sent.
        .eq("user_id", uid).like("gmail_message_id", "stmt:%").gte("txn_at", new Date(Date.parse(CHECKED_SINCE) - 75 * 86400000).toISOString())
        .order("id").range(from, from + size - 1) as never),
    ]);
    if (rows.error) throw rows.error;
    const ranAt = controls?.ran_at ?? null;
    const since = Object.values(checks.checks).filter((c) => ranAt && c.checked_at > ranAt).length;
    return respond({
      // What a statement showed comes from its own record, so one just unlocked counts at once.
      look: worthALook([...(controls?.findings ?? []).filter((f) => !f.key.startsWith(FROM_STATEMENT)), ...statementFindings(checks, new Date()).findings]),
      ran_at: ranAt, ran_ok: controls?.ok ?? false,
      to_check: controls?.waiting == null ? null : Math.max(0, controls.waiting - since),
      checked: checkedStatements(checks, rows.rows, cards, reissuedCards()),
    });
  } catch (e) {
    console.error("[statements] saved:", why(e));
    return respond({ error: "Couldn’t load your statement checks." }, 503);
  }
}

export async function POST(req: Request) {
  const sb = await createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return respond({ error: "Sign in to check your statements." }, 401);
  const body = await req.json().catch(() => null) as { bank?: unknown; password?: unknown } | null;
  const family = typeof body?.bank === "string" && /^[a-z]{2,10}$/.test(body.bank) ? body.bank : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (!family) return respond({ error: "Choose a bank." }, 400);
  if (!password.trim() || password.length > 100) return respond({ error: "Type the statement’s password." }, 400);
  const bank = bankName(family);

  try {
    const admin = rewardsAdminClient();
    const box = await mailboxOf(sb, user.id);
    if (!box) return respond({ error: "Connect Gmail in Cards, Settings first." }, 409);
    const [checks, rowIds] = await Promise.all([loadStatementChecks(admin, user.id), statementRowIds(sb, user.id)]);

    const read: ReadStatement[] = [];
    let found = 0, locked = 0, damaged = 0, left = 0;
    await withMailbox(box.open(), 90_000, async (source) => {
      const mails = (await source.searchHeaders(statementQuery(CHECKED_SINCE), { files: true })).map((h) => ({ ...h, sentAt: h.receivedAt }));
      const waiting = waitingStatements(mails, checks, rowIds).filter((w) => w.family === family).map((w) => w.id);
      // One that didn't add up can be tried again, in case cardIQ has since learned its layout.
      const again = mails.filter((m) => checks.checks[m.id]?.result === "didnt_balance" && familyOf({ from: m.from, subject: m.subject, attachments: m.files }) === family).map((m) => m.id);
      const wanted = [...waiting, ...again];
      found = Math.min(wanted.length, MOST_AT_ONCE);
      left = wanted.length - found;
      for (const id of wanted.slice(0, MOST_AT_ONCE)) {
        const mail = mails.find((m) => m.id === id)!;
        const { attachments } = await source.fetchMessage(id);
        try {
          const one = await readStatementMail({ gmail_id: id, family, subject: mail.subject, date: mail.sentAt! }, attachments, passwordTries(password));
          if (one === "locked") locked++;
          else read.push(...one);
        } catch (e) {
          damaged++;
          console.error(`[statements] ${family} file:`, why(e));
        }
      }
    });
    if (!found) return respond({ error: `No ${bank} statement is waiting.` }, 404);
    if (!read.length) {
      return locked
        ? respond({ error: `That password didn’t open ${found === 1 ? `the ${bank} statement` : `any ${bank} statement`}.` }, 422)
        : respond({ error: `The ${bank} file looks damaged, so nothing was read. Open it from your email to check.` }, 422);
    }

    const opened = new Set(read.map((r) => r.gmail_id)).size;
    const match = await compareStatements(sb, user.id, read, Object.values(checks.checks).map((c) => c.cards), new Date());
    // This order matters: once a statement's rows are in, it no longer counts as waiting.
    const billed = await noteBilled(sb, user.id, billedUpdates(match));
    const added = await addMissing(sb, user.id, match);
    for (let attempt = 1; ; attempt++) {
      try {
        await saveStatementChecks(admin, user.id, match.checks);
        break;
      } catch (e) {
        if (attempt === 3) throw e;
      }
    }
    const unread = match.checks.filter((c) => c.result === "didnt_balance").length;
    return respond({ opened, unread, locked, damaged, left, added, billed });
  } catch (e) {
    console.error("[statements] check:", why(e));
    return respond({ error: `Couldn’t finish checking ${bank}. Nothing is added twice, so it’s safe to try again.` }, 503);
  }
}
