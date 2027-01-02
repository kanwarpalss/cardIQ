import { ImapSource } from "../gmail/mail-source";
import { CHECKED_SINCE } from "./checks";
import { STATEMENT_MAIL_QUERY, type StatementMail } from "./email-dates";
import { statementQuery } from "./families";

// Statements arrive once a month, so one look at the mailbox lasts six hours.
// A close that falls inside that gap is still right: the expected day fills in.
const KEEP_MS = 6 * 3600_000;
const LIMIT_MS = 45_000;
const kept = new Map<string, { at: number; mails: StatementMail[] }>();
const running = new Map<string, Promise<StatementMail[]>>();

async function read(user: string, pass: string, query = STATEMENT_MAIL_QUERY): Promise<StatementMail[]> {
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

const SCREEN_KEEP_MS = 10 * 60_000;
const forScreen = new Map<string, { at: number; mails: Promise<StatementMail[]> }>();
/** The same list for the Statements screen, looked up at most once in ten minutes. */
export function recentCardStatementMails(user: string, pass: string, now = Date.now()): Promise<StatementMail[]> {
  const last = forScreen.get(user);
  if (last && now - last.at < SCREEN_KEEP_MS) return last.mails;
  const mails = cardStatementMails(user, pass);
  forScreen.set(user, { at: now, mails });
  // A failed look isn't kept, so the next one asks again.
  mails.catch(() => { if (forScreen.get(user)?.mails === mails) forScreen.delete(user); });
  return mails;
}

/** Statement emails' senders, subjects, times and file names. Falls back to the last good look if Gmail fails. */
export async function statementMails(user: string, pass: string, now = Date.now()): Promise<StatementMail[]> {
  const last = kept.get(user);
  if (last && now - last.at < KEEP_MS) return last.mails;
  let job = running.get(user);
  if (!job) {
    job = read(user, pass).finally(() => running.delete(user));
    running.set(user, job);
  }
  try {
    const mails = await job;
    kept.set(user, { at: now, mails });
    return mails;
  } catch (e) {
    console.error("[statement dates]", e instanceof Error ? e.message : e);
    if (last) return last.mails;
    throw e;
  }
}
