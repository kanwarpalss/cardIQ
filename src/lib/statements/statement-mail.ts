import { ImapSource } from "../gmail/mail-source";
import { CHECKED_SINCE } from "./checks";
import { STATEMENT_MAIL_QUERY, type StatementMail } from "./email-dates";
import { statementQuery } from "./families";

const LIMIT_MS = 45_000;

async function read(user: string, pass: string, query: string): Promise<StatementMail[]> {
  const source = new ImapSource(user, pass);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const headers = await Promise.race([
      source.searchHeaders(query, { files: true }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Gmail took too long to answer.")), LIMIT_MS);
      }),
    ]);
    return headers.map(({ id, from, subject, receivedAt, files }) => ({ id, from, subject, sentAt: receivedAt, files }));
  } finally {
    clearTimeout(timer);
    // A stalled connection must not hold up the answer.
    void source.close().catch((e) => console.warn("[statement dates] close:", e instanceof Error ? e.message : e));
  }
}

/** Every bank's statement emails since checking began, read fresh. Throws if Gmail fails. */
export const cardStatementMails = (user: string, pass: string) => read(user, pass, statementQuery(CHECKED_SINCE));

// One look per mailbox and search, shared by everyone who asks within `keepMs`.
const looks = new Map<string, { at: number; mails: Promise<StatementMail[]> }>();
function look(user: string, pass: string, query: string, keepMs: number, now: number): Promise<StatementMail[]> {
  const key = `${user}|${query}`, last = looks.get(key);
  if (last && now - last.at < keepMs) return last.mails;
  const mails = read(user, pass, query);
  looks.set(key, { at: now, mails });
  // A failed look isn't kept, so the next one asks again.
  mails.catch(() => { if (looks.get(key)?.mails === mails) { if (last) looks.set(key, last); else looks.delete(key); } });
  return mails;
}

/** The unchecked-statement list for the Statements screen, looked up at most once in ten minutes. */
export const recentCardStatementMails = (user: string, pass: string, now = Date.now()) => look(user, pass, statementQuery(CHECKED_SINCE), 10 * 60_000, now);

/**
 * Two years of statement emails, for closing dates and points. Statements arrive once a month, so one
 * look lasts six hours; a close inside that gap is still right, because the expected day fills in.
 * Falls back to the last good look if Gmail fails.
 */
export async function statementMails(user: string, pass: string, now = Date.now()): Promise<StatementMail[]> {
  try {
    return await look(user, pass, STATEMENT_MAIL_QUERY, 6 * 3600_000, now);
  } catch (e) {
    console.error("[statement dates]", e instanceof Error ? e.message : e);
    // A failed look puts the last good one back.
    const last = looks.get(`${user}|${STATEMENT_MAIL_QUERY}`);
    if (last) return last.mails;
    throw e;
  }
}
