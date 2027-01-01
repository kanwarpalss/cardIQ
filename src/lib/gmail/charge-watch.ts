// The missing-charge watch: is any bank email, sender or card behaving as if a
// charge went missing without an error?
//
// History: this ran as GET /api/gmail/format-watch, called weekly by a cloud
// task with a shared secret. The cloud computer was never allowed to reach
// cardIQ, so all 8 runs from 1 Nov to 20 Dec 2026 checked nothing. It now runs
// on the Mac mini (scripts/charge-watch.ts, PM2 `cardiq-watch`), next to the
// data, with no public address and no secret.
//
// Reads Gmail (read-only) as well as the database, because mail from a sender
// the sync doesn't search never reaches the database at all.

import type { SupabaseClient } from "@supabase/supabase-js";
import { BANK_EMAIL_SENDERS } from "../cards/registry";
import { decrypt } from "../crypto";
import {
  findQuietCards,
  findUnrecognizedFormatCandidates,
  QUIET_LOOKBACK_DAYS,
  type QuietCardTxn,
  type SeenRow,
} from "../parsers/format-watch";
import { archivedWatchSource, MAILBOX_WINDOW_DAYS, runMailboxWatch } from "./mailbox-watch";
import { pickMailSource } from "./mail-source";
import { loadStatementChecks, waitingStatements } from "../statements/checks";
import { cardStatementMails } from "../statements/statement-mail";

const PAGE = 1000;
const DAY_MS = 86400 * 1000;

/**
 *   unparsed        fetched from a known bank, but no transaction came of it
 *   unlisted_sender mentions a card, from a sender the sync never searches
 *   quiet_card      a regularly used card has stopped showing charges
 *   no_card         a stored transaction has no card number, so no tab shows it
 *   statement_ready a card statement nobody has checked yet
 *   check_failed    part of this check couldn't run, so silence proves nothing
 */
export type WatchKind = "unparsed" | "unlisted_sender" | "quiet_card" | "no_card" | "statement_ready" | "check_failed";

export type WatchCandidate = {
  /** Stable across runs, so an answered finding never comes back. */
  key: string;
  kind: WatchKind;
  date: string | null;
  sender: string;
  subject: string;
  matched_last4: string;
  snippet: string;
};

export type WatchResult = {
  scanned: number;
  mailboxChecked: number;
  windowDays: number;
  lastSync: string | null;
  candidates: WatchCandidate[];
};

function dateOf(internalDate: number | null | undefined): string | null {
  return internalDate ? new Date(internalDate).toISOString().slice(0, 10) : null;
}

/**
 * How far back to search the mailbox. A watch that was down must look back over
 * the whole gap when it returns, or the mail from those days is never checked.
 */
export function windowFor(lastGoodRun: string | null | undefined, now: number): number {
  const t = lastGoodRun ? Date.parse(lastGoodRun) : NaN;
  if (!Number.isFinite(t) || t > now) return MAILBOX_WINDOW_DAYS;
  return Math.max(MAILBOX_WINDOW_DAYS, Math.ceil((now - t) / DAY_MS) + 7);
}

/** Ids of every row that came from a statement since the cycle before last. */
export async function statementRowIds(sb: SupabaseClient, uid: string): Promise<string[]> {
  const ids: string[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await sb.from("transactions").select("gmail_message_id")
      .eq("user_id", uid).like("gmail_message_id", "stmt:%").order("gmail_message_id").range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    ids.push(...(data ?? []).map((r) => r.gmail_message_id as string));
    if (!data || data.length < PAGE) return ids;
  }
}

export async function runChargeWatch(sb: SupabaseClient, windowDays = MAILBOX_WINDOW_DAYS): Promise<WatchResult> {
  const { data: settings, error: settingsErr } = await sb
    .from("user_settings")
    .select("user_id, gmail_user, gmail_app_password_encrypted, google_refresh_token_encrypted, last_gmail_sync_at")
    .limit(1)
    .single();
  if (settingsErr || !settings) throw new Error(`user settings: ${settingsErr?.message ?? "no user"}`);
  const uid = settings.user_id as string;

  const { data: cards, error: cardsErr } = await sb.from("cards").select("last4").eq("user_id", uid);
  if (cardsErr) throw new Error(`cards: ${cardsErr.message}`);
  // With no cards nothing can ever match, which would read as "all clear".
  if (!cards?.length) throw new Error("cards: none on file, so nothing could be checked");
  const knownLast4s = new Set(cards.map((c) => c.last4 as string));
  const bankDomains = [...new Set(BANK_EMAIL_SENDERS)];

  const rows: SeenRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await sb
      .from("gmail_seen_messages")
      .select("gmail_message_id, raw_from, raw_subject, raw_body, internal_date")
      .eq("user_id", uid)
      .is("txn_id", null)
      .not("raw_body", "is", null)
      .order("gmail_message_id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`gmail_seen_messages: ${error.message}`);
    for (const r of data ?? []) {
      rows.push({
        gmail_message_id: r.gmail_message_id,
        raw_from: r.raw_from || "",
        raw_subject: r.raw_subject || "",
        raw_body: r.raw_body || "",
        internal_date: r.internal_date,
      });
    }
    if (!data || data.length < PAGE) break;
  }

  const candidates: WatchCandidate[] = findUnrecognizedFormatCandidates(rows, knownLast4s, bankDomains).map((c) => ({
    key: `mail:${c.gmail_message_id}`,
    kind: "unparsed" as const,
    date: dateOf(c.internal_date),
    sender: c.sender,
    subject: c.subject,
    matched_last4: c.matched_last4,
    snippet: c.snippet,
  }));
  const checkFailed = (part: string, why: string) =>
    candidates.push({ key: `failed:${part}`, kind: "check_failed", date: null, sender: "charge-watch", subject: part, matched_last4: "", snippet: why });

  // ── Mail the sync never fetches ───────────────────────────────────────────
  let mailboxChecked = 0;
  try {
    const source = pickMailSource({
      imapUser: settings.gmail_user,
      imapPass: settings.gmail_app_password_encrypted ? decrypt(settings.gmail_app_password_encrypted) : undefined,
      oauthRefreshToken: settings.google_refresh_token_encrypted ? decrypt(settings.google_refresh_token_encrypted) : undefined,
    });
    const archived = archivedWatchSource(source, {
      async read(id) {
        const { data, error } = await sb.from("gmail_seen_messages")
          .select("gmail_message_id, raw_from, raw_subject, raw_body, internal_date")
          .eq("user_id", uid).eq("gmail_message_id", id).maybeSingle();
        if (error) throw new Error(`archive read failed: ${error.message}`);
        if (!data) return null;
        if (data.raw_body == null) throw new Error("archived email body unavailable");
        return { ...data, raw_from: data.raw_from ?? "", raw_subject: data.raw_subject ?? "", raw_body: data.raw_body ?? "" };
      },
      async write(message) {
        const { error } = await sb.from("gmail_seen_messages").upsert({
          user_id: uid, gmail_message_id: message.id,
          raw_from: message.from, raw_subject: message.subject,
          raw_body: message.textBody, internal_date: message.internalDate,
        }, { onConflict: "user_id,gmail_message_id", ignoreDuplicates: true });
        if (error) throw new Error(`archive write failed: ${error.message}`);
      },
    });
    const mailbox = await runMailboxWatch(archived, knownLast4s, bankDomains, windowDays);
    mailboxChecked = mailbox.checked;
    if (mailbox.error) checkFailed("mailbox", mailbox.error);
    for (const c of mailbox.candidates) {
      candidates.push({ key: `mail:${c.gmail_message_id}`, kind: "unlisted_sender", date: dateOf(c.internal_date), sender: c.sender, subject: c.subject, matched_last4: c.matched_last4, snippet: c.snippet });
    }
  } catch (e) {
    checkFailed("mailbox", (e as Error).message);
  }

  // ── Statements nobody has checked ─────────────────────────────────────────
  // No bank emails about its fees, and few about refunds: only the locked PDF has them.
  try {
    if (settings.gmail_user && settings.gmail_app_password_encrypted) {
      const [rowIds, checks, mails] = await Promise.all([
        statementRowIds(sb, uid), loadStatementChecks(sb, uid),
        cardStatementMails(settings.gmail_user, decrypt(settings.gmail_app_password_encrypted).replace(/\s+/g, "")),
      ]);
      for (const m of waitingStatements(mails, checks, rowIds)) {
        candidates.push({ key: `statement:${m.id}`, kind: "statement_ready", date: m.received_on, sender: "statements", subject: m.label, matched_last4: "", snippet: "" });
      }
    }
  } catch (e) {
    checkFailed("card statements", (e as Error).message);
  }

  // ── Cards that went quiet ─────────────────────────────────────────────────
  const quietTxns: QuietCardTxn[] = [];
  const since = new Date(Date.now() - QUIET_LOOKBACK_DAYS * DAY_MS).toISOString();
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await sb.from("transactions").select("card_last4, txn_type, txn_at")
      .eq("user_id", uid).gte("txn_at", since).order("txn_at").range(from, from + PAGE - 1);
    if (error) {
      checkFailed("quiet cards", error.message);
      break;
    }
    quietTxns.push(...((data ?? []) as QuietCardTxn[]));
    if (!data || data.length < PAGE) break;
  }
  for (const q of findQuietCards(quietTxns, [...knownLast4s], new Date())) {
    candidates.push({
      key: `quiet:${q.last4}:${q.lastChargeAt.slice(0, 10)}`,
      kind: "quiet_card",
      date: q.lastChargeAt.slice(0, 10),
      sender: "transactions",
      subject: `No charges on card ${q.last4} for ${q.daysQuiet} days`,
      matched_last4: q.last4,
      snippet: `Longest earlier gap was ${q.longestGapDays} days.`,
    });
  }

  // ── Transactions no tab can show under a card ─────────────────────────────
  const { data: noCard, error: noCardErr } = await sb.from("transactions")
    .select("id, txn_at, amount_inr, merchant, raw_subject")
    .eq("user_id", uid).or("card_last4.is.null,card_last4.eq.");
  if (noCardErr) checkFailed("cardless charges", noCardErr.message);
  for (const r of noCard ?? []) {
    candidates.push({
      key: `nocard:${r.id}`,
      kind: "no_card",
      date: String(r.txn_at).slice(0, 10),
      sender: "transactions",
      subject: r.raw_subject ?? "",
      matched_last4: "",
      snippet: `₹${r.amount_inr} at ${r.merchant ?? "unknown merchant"}`,
    });
  }

  return { scanned: rows.length, mailboxChecked, windowDays, lastSync: settings.last_gmail_sync_at ?? null, candidates };
}

// ─── The report the AI HQ "needs your yes" list reads ────────────────────────

export type CheckReport = {
  check: string;
  ran_at: string;
  ok: boolean;
  summary: string;
  items: { key: string; text: string }[];
  /** Newest run where every part worked; carried forward through failures. */
  last_good: string | null;
};

/** Older unparsed mail was reviewed by hand on 31 Oct and 25 Dec 2026 (marketing and declines). */
export const REPORT_UNPARSED_DAYS = 35;

const shortDay = (iso: string | null) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }) : "undated");

/** All the waiting statements as one item, because one sitting clears them all. A new month asks again. */
function statementsItem(waiting: WatchCandidate[]): { key: string; text: string }[] {
  if (!waiting.length) return [];
  const newest = waiting.map((c) => c.date ?? "").sort().at(-1)!.slice(0, 7);
  const names = waiting.map((c) => `${c.subject} (${shortDay(c.date)})`).join(", ");
  return [{
    key: `statements:${newest}`,
    text: `${waiting.length === 1 ? "1 card statement hasn't" : `${waiting.length} card statements haven't`} been checked against cardIQ: ${names}. Until they are, missed refunds and bank fees on them stay hidden. Run “npm run statements” in the cardIQ folder and type what it asks for.`,
  }];
}

const PLAIN: Record<Exclude<WatchKind, "check_failed" | "statement_ready">, (c: WatchCandidate) => string> = {
  unparsed: (c) => `Bank email on ${c.date ?? "an unknown date"} about card ${c.matched_last4} never became a charge: “${c.subject.trim()}”`,
  unlisted_sender: (c) => `Card email from an address cardIQ doesn't read (${c.sender}), ${c.date ?? "undated"}: “${c.subject.trim()}”`,
  quiet_card: (c) => `${c.subject}. ${c.snippet} Is that right, or did its emails stop?`,
  no_card: (c) => `A saved charge has no card number, so no tab shows it: ${c.snippet} on ${c.date}`,
};

export function buildReport(result: WatchResult, prevLastGood: string | null, now: Date): CheckReport {
  const cutoff = new Date(now.getTime() - Math.max(REPORT_UNPARSED_DAYS, result.windowDays) * DAY_MS).toISOString().slice(0, 10);
  const failed = result.candidates.filter((c) => c.kind === "check_failed");
  const items = result.candidates.flatMap((c) =>
    c.kind === "check_failed" || c.kind === "statement_ready" || (c.kind === "unparsed" && c.date !== null && c.date < cutoff)
      ? [] : [{ key: c.key, text: PLAIN[c.kind](c) }]);
  items.push(...statementsItem(result.candidates.filter((c) => c.kind === "statement_ready")));
  const ok = failed.length === 0;
  const ran_at = now.toISOString();
  return {
    check: "cardiq-charge-watch",
    ran_at,
    ok,
    summary: ok
      ? `Checked ${result.scanned} stored emails and ${result.mailboxChecked} mailbox matches over ${result.windowDays} days: ${items.length} to look at.`
      : `Only partly ran. ${failed.map((c) => `${c.subject}: ${c.snippet}`).join("; ")}`,
    items,
    last_good: ok ? ran_at : prevLastGood,
  };
}

export function failureReport(message: string, prevLastGood: string | null, now: Date): CheckReport {
  return { check: "cardiq-charge-watch", ran_at: now.toISOString(), ok: false, summary: `Did not run: ${message}`, items: [], last_good: prevLastGood };
}
