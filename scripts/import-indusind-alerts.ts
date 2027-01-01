/**
 * import-indusind-alerts.ts — one-off: bring in IndusInd's charge emails.
 *
 * cardIQ only started reading transactionalert@indusind.com on 1 Jan 2027.
 * Until then this card's charges came from its statements (`stmt:` rows). So for
 * every old alert:
 *   - already added from a statement → its email id goes on the excluded list
 *     (migration 023), so a full-history sync, reprocess or wipe can't add the
 *     same dinner a second time;
 *   - not in cardIQ → added, exactly as the sync would.
 * Pairing is one to one, by the same rule the statement reconciliation uses.
 *
 * Also saves the IndusInd and AU cards if they're missing, and links existing
 * rows to them. READ-ONLY by default:
 *   npx tsx scripts/import-indusind-alerts.ts --au <last4> [--apply]
 */
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });

import { createClient } from "@supabase/supabase-js";
import { categorizeFull } from "../src/lib/categorize";
import { resolveTxnCategory } from "../src/lib/category-taxonomy";
import { loadCategoryAliases } from "../src/lib/category-taxonomy-store";
import { decrypt } from "../src/lib/crypto";
import { loadExcludedMessageIds } from "../src/lib/excluded-messages";
import { ImapSource } from "../src/lib/gmail/mail-source";
import { stripHtml } from "../src/lib/gmail/strip";
import { cleanMerchant } from "../src/lib/merchant-clean";
import { parseTxnEmail } from "../src/lib/parsers/registry";
import { matchLines, type DbTxn, type StmtLineRef } from "../src/lib/statements/reconcile";

const APPLY = process.argv.includes("--apply");
const option = (name: string) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);
const istDay = (d: Date) => new Date(d.getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);

async function main() {
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data: s, error } = await sb.from("user_settings").select("user_id, gmail_user, gmail_app_password_encrypted")
    .not("gmail_app_password_encrypted", "is", null).limit(1).single();
  if (error || !s) throw new Error(`No mailbox credentials: ${error?.message}`);
  const uid = s.user_id as string;
  const must = <T>(r: { data: T | null; error: { message: string } | null }): T => {
    if (r.error) throw new Error(r.error.message);
    return r.data as T;
  };

  const { ids, mails } = await (async () => {
    // Three connections, each reading a third of the alerts.
    const open = () => new ImapSource(s.gmail_user as string, decrypt(s.gmail_app_password_encrypted as string).replace(/\s+/g, ""));
    const sources = [open(), open(), open()];
    try {
      // A connection can only read what it found itself, so each one searches.
      let found: string[] = [];
      const read = await Promise.all(sources.map(async (src, i) => {
        const out = [];
        found = await src.search('from:transactionalert@indusind.com subject:"transaction alert"');
        for (const id of found.filter((_, k) => k % sources.length === i)) out.push(await src.fetchMessage(id));
        return out;
      }));
      return { ids: found, mails: read.flat() };
    } finally {
      await Promise.all(sources.map((x) => x.close()));
    }
  })();

  const excludedIds = await loadExcludedMessageIds(sb, uid);
  const alerts = mails.flatMap((m) => {
    const body = m.textBody.length > 80 ? m.textBody : stripHtml(m.htmlBody);
    const parsed = excludedIds.has(m.id) ? null : parseTxnEmail(m.from, m.subject, body);
    return parsed ? [{ mail: m, body, parsed }] : [];
  }).sort((a, b) => a.parsed.txn_at.getTime() - b.parsed.txn_at.getTime());
  const cards = [...new Set(alerts.map((a) => a.parsed.card_last4))];
  console.log(`${ids.length} alert emails; ${alerts.length} are approved charges; ${ids.length - alerts.length} declined or already excluded.`);

  const stored = must(await sb.from("transactions").select("id, card_last4, amount_inr, txn_type, txn_at, original_currency, original_amount, gmail_message_id")
    .eq("user_id", uid).in("card_last4", cards.length ? cards : ["none"]).limit(1000));
  const have = new Set(stored.map((r) => r.gmail_message_id as string));
  const fresh = alerts.filter((a) => !have.has(a.mail.id));
  // An alert plays the part of the statement line: same card, direction and amount, within three days.
  const lines: StmtLineRef[] = fresh.map((a) => ({
    key: a.mail.id, cardLast4: a.parsed.card_last4, date: istDay(a.parsed.txn_at), amount: a.parsed.amount_inr, direction: a.parsed.txn_type,
    description: a.parsed.merchant_raw ?? "", merchant: a.parsed.merchant_raw ?? "", kind: "purchase", foreign: null, page: 0,
  }));
  const txns: DbTxn[] = stored.filter((r) => String(r.gmail_message_id).startsWith("stmt:")).map((r) => ({
    id: r.id as string, card_last4: r.card_last4 as string, amount_inr: Number(r.amount_inr), txn_type: r.txn_type as "debit" | "credit",
    day: istDay(new Date(r.txn_at as string)), original_currency: r.original_currency as string | null,
    original_amount: r.original_amount == null ? null : Number(r.original_amount),
  }));
  const { matches, unmatchedLines } = matchLines(lines, txns);
  const missing = fresh.filter((a) => unmatchedLines.some((l) => l.key === a.mail.id));
  console.log(`${matches.length} already added from statements (their emails go on the excluded list); ${missing.length} missing:`);
  for (const a of missing) console.log(`  ${istDay(a.parsed.txn_at)} ••${a.parsed.card_last4} ₹${a.parsed.amount_inr} ${a.parsed.merchant_raw}`);

  const au = option("--au");
  if (au && !/^\d{4}$/.test(au)) throw new Error("--au needs four digits");
  const wanted = [...cards.map((last4) => ({ last4, product_key: "indusind_credit_card" })), ...(au ? [{ last4: au, product_key: "au_cheq" }] : [])];
  const saved = must(await sb.from("cards").select("id, last4").eq("user_id", uid));
  const cardIds = new Map(saved.map((c) => [c.last4 as string, c.id as string]));
  for (const c of wanted) console.log(`Card ••${c.last4}: ${cardIds.has(c.last4) ? "already saved" : APPLY ? "saving" : "would be saved"} (${c.product_key})`);
  if (!APPLY) return console.log("\nDry run: nothing written. Add --apply to write.");

  for (const c of wanted.filter((x) => !cardIds.has(x.last4))) {
    const [card] = must(await sb.from("cards").insert({ user_id: uid, ...c }).select("id"));
    cardIds.set(c.last4, card.id as string);
  }
  // Exclusions first: if anything after this stops, no alert can be counted twice.
  if (matches.length) {
    must(await sb.from("excluded_messages").upsert(matches.map((m) => ({
      user_id: uid, gmail_message_id: m.line.key, reason: "statement:already_added",
      detail: `${m.line.cardLast4} ${m.line.date} debit ${m.line.amount}`,
    })), { onConflict: "user_id,gmail_message_id" }).select("gmail_message_id"));
  }
  const mappings = must(await sb.from("merchant_mappings").select("raw_name, normalized_name, category, subcategory").eq("user_id", uid).limit(1000));
  const byName = new Map(mappings.map((m) => [String(m.raw_name).toLowerCase(), m]));
  const aliases = await loadCategoryAliases(sb, uid);
  let added = 0;
  for (const a of missing) {
    const cleaned = cleanMerchant(a.parsed.merchant_raw);
    const mapping = byName.get((a.parsed.merchant_raw ?? "").toLowerCase()) ?? byName.get((cleaned ?? "").toLowerCase());
    const merchant = (mapping?.normalized_name as string | undefined) ?? cleaned ?? null;
    const filed = resolveTxnCategory(mapping as { category?: string | null; subcategory?: string | null } | undefined, categorizeFull(merchant), aliases);
    const row = must(await sb.from("transactions").upsert({
      user_id: uid, card_id: cardIds.get(a.parsed.card_last4) ?? null, card_last4: a.parsed.card_last4,
      amount_inr: a.parsed.amount_inr, original_currency: "INR", original_amount: a.parsed.amount_inr, low_confidence: false,
      merchant, category: filed.category, subcategory: filed.subcategory, txn_type: a.parsed.txn_type, txn_at: a.parsed.txn_at.toISOString(),
      gmail_message_id: a.mail.id, raw_subject: a.mail.subject, raw_body: a.body,
    }, { onConflict: "user_id,gmail_message_id", ignoreDuplicates: true }).select("id"));
    added += row!.length;
    if (row!.length) must(await sb.from("gmail_seen_messages").upsert({
      user_id: uid, gmail_message_id: a.mail.id, raw_from: a.mail.from, raw_subject: a.mail.subject, raw_body: a.body,
      internal_date: a.mail.internalDate, txn_id: row![0].id,
    }, { onConflict: "user_id,gmail_message_id" }).select("gmail_message_id"));
  }
  for (const c of wanted) must(await sb.from("transactions").update({ card_id: cardIds.get(c.last4)! }).eq("user_id", uid).eq("card_last4", c.last4).is("card_id", null).select("id"));
  console.log(`\nAdded ${added} charges; excluded ${matches.length} emails already counted from statements.`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
