/** Read every saved purchase email again with today's readers: add orders that were
 * never stored, correct unlinked ones, and take out rows that were never purchases.
 * No Gmail access. Decisions made by hand, and amounts under a confirmed link, are
 * never changed (see src/lib/stored-order-recovery.ts).
 *
 *   npx tsx scripts/recover-stored-orders.ts                       preview only
 *   npx tsx scripts/recover-stored-orders.ts --apply --expect=<fingerprint>
 *   --mail=<folder>     also read mail-*.jsonl downloads ({id, from, subject, text, html, at}),
 *                       and keep their text in gmail_seen_messages where none is saved
 *   --preview=<file>    write the full before/after list to a private file
 * Afterwards run sync-orders-offline.ts to link the new orders to card charges.
 */
import { config } from "dotenv";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { planOrderWorkflow, type WorkflowOrder } from "../src/lib/order-workflow";
import { readOrderWorkflow } from "../src/lib/order-workflow-store";
import { planStoredOrderRepair, type OrderUpdate, type StoredOrder, type StoredReceipt } from "../src/lib/stored-order-recovery";
config({ path: ".env.local" });

const option = (name: string) => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
// Voucher emails carry codes and PINs. They have their own, redacted, path.
const VOUCHER_MAIL = /@(?:[\w-]+\.)*(?:gyftr\.com|woohoo\.in|amazonpay\.in)|ishop/i;

async function inGroups<T>(list: readonly T[], size: number, run: (item: T) => Promise<void>) {
  for (let i = 0; i < list.length; i += size) await Promise.all(list.slice(i, i + size).map(run));
}

/** All pages of a query, four at a time, in a fixed order. */
async function readAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>, size: number): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += size * 4) {
    const pages = await Promise.all([0, 1, 2, 3].map(i => page(from + i * size, from + (i + 1) * size - 1)));
    for (const { data, error } of pages) {
      if (error) throw new Error(error.message);
      rows.push(...(data as T[] ?? []));
    }
    if (((pages[3].data as T[] | null)?.length ?? 0) < size) return rows;
  }
}

function downloaded(folder: string, userId: string): StoredReceipt[] {
  return readdirSync(folder).filter(f => /^mail-.*\.jsonl$/.test(f)).sort()
    .flatMap(f => readFileSync(join(folder, f), "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line)))
    .filter(m => !VOUCHER_MAIL.test(m.from ?? ""))
    .map(m => ({ user_id: userId, gmail_message_id: m.id, raw_from: m.from, raw_subject: m.subject, raw_body: m.text, internal_date: m.at, html: m.html }));
}

/** Keep the text so the next reader improvement needs no download. Never overwrites. */
async function keepText(client: SupabaseClient, userId: string, mails: readonly StoredReceipt[]) {
  const rows = mails.filter(m => m.raw_body).map(m => ({ user_id: userId, gmail_message_id: m.gmail_message_id,
    raw_from: m.raw_from, raw_subject: m.raw_subject, raw_body: m.raw_body, internal_date: m.internal_date }));
  let saved = 0;
  for (let i = 0; i < rows.length; i += 50) {
    const { data, error } = await client.from("gmail_seen_messages").upsert(rows.slice(i, i + 50), { onConflict: "user_id,gmail_message_id", ignoreDuplicates: true }).select("gmail_message_id");
    if (error) throw new Error(`Saving mail text stopped: ${error.message}`);
    saved += data?.length ?? 0;
  }
  await inGroups(rows, 8, async ({ user_id, gmail_message_id, ...text }) => {
    const { data, error } = await client.from("gmail_seen_messages").update(text)
      .eq("user_id", user_id).eq("gmail_message_id", gmail_message_id).is("raw_body", null).select("gmail_message_id");
    if (error) throw new Error(`Saving mail text stopped: ${error.message}`);
    saved += data?.length ?? 0;
  });
  return saved;
}

const count = (list: readonly string[]) => list.reduce<Record<string, number>>((n, k) => ({ ...n, [k]: (n[k] ?? 0) + 1 }), {});

async function main() {
  const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  const { data: users, error: userError } = await client.from("user_settings").select("user_id").limit(2);
  if (userError || users?.length !== 1) throw new Error("This needs exactly one account; nothing has been changed.");
  const userId = users[0].user_id as string;

  const extra = option("mail") ? downloaded(option("mail")!, userId) : [];
  const first = await client.from("transactions").select("txn_at").eq("user_id", userId).order("txn_at").limit(1);
  if (first.error || !first.data.length) throw new Error("Couldn't read the first card charge; nothing has been changed.");
  const since = Date.parse(first.data[0].txn_at) - 5 * 86_400_000;
  const [workflow, saved, orders] = await Promise.all([
    readOrderWorkflow(client, userId),
    readAll<StoredReceipt>((from, to) => client.from("gmail_seen_messages").select("user_id,gmail_message_id,raw_from,raw_subject,raw_body,internal_date")
      .eq("user_id", userId).not("raw_body", "is", null).order("gmail_message_id").range(from, to), 500),
    readAll<StoredOrder>((from, to) => client.from("orders").select("id,gmail_message_id,order_at,source,kind,merchant_name,order_ref,total_amount,card_paid_amount,voucher_paid_amount,voucher_brand_key,payment_evidence,items,txn_id,review_status,match_reviewed_at")
      .eq("user_id", userId).order("id").range(from, to), 1000),
  ]);
  const number = (v: unknown) => v == null ? null : Number(v);
  const stored = orders.map(o => ({ ...o, total_amount: number(o.total_amount), card_paid_amount: number(o.card_paid_amount), voucher_paid_amount: number(o.voucher_paid_amount) }));
  // A downloaded mail comes first: it still has the HTML that the saved copy lost.
  const plan = planStoredOrderRepair([...extra, ...saved], stored, userId, since);
  const fingerprint = createHash("sha256").update(JSON.stringify(plan)).digest("hex");
  const changes: OrderUpdate[] = [...plan.updates, ...plan.notPurchases];
  // What linking will do with the result. Nothing here is written.
  const patches = new Map(changes.map(c => [c.id, c.patch]));
  const forecast = planOrderWorkflow({ ...workflow, orders: [
    ...workflow.orders.map(o => ({ ...o, ...patches.get(o.id) })),
    ...plan.inserts.map(i => ({ ...i, id: `new:${i.gmail_message_id}`, txn_id: null, review_status: "unmatched", match_confidence: null, duplicate_of: null, voucher_draws: [] })),
  ] as WorkflowOrder[] });
  const linked = (list: readonly WorkflowOrder[]) => count(list.filter(o => o.txn_id && o.kind === "order" && !o.duplicate_of)
    .map(o => o.review_status === "confirmed" ? `confirmed, ${o.items?.length ? "with" : "no"} items` : o.review_status));
  if (option("preview")) await writeFile(option("preview")!, JSON.stringify({ ...plan, forecast: { before: workflow.orders, after: forecast.orders, txns: workflow.txns } }), { mode: 0o600 });

  const apply = process.argv.includes("--apply");
  const done = { textSaved: 0, added: 0, changed: 0, skippedBecauseChangedMeanwhile: 0 };
  if (apply) {
    if (option("expect") !== fingerprint) throw new Error("The preview changed or was not supplied. Run a fresh preview first; nothing has been changed.");
    const folder = join(homedir(), ".cardiq-backups");
    await mkdir(folder, { recursive: true, mode: 0o700 });
    await writeFile(join(folder, `order-repair-${new Date().toISOString().replace(/:/g, "-")}.json`),
      JSON.stringify({ fingerprint, added: plan.inserts.map(i => i.gmail_message_id), changed: changes }), { mode: 0o600, flag: "wx" });
    done.textSaved = await keepText(client, userId, extra);
    for (let i = 0; i < plan.inserts.length; i += 100) {
      const { data, error } = await client.from("orders").upsert(plan.inserts.slice(i, i + 100), { onConflict: "user_id,gmail_message_id", ignoreDuplicates: true }).select("id");
      if (error) throw new Error(`Stopped while adding: ${error.message}. What was added stays; a fresh preview skips it.`);
      done.added += data?.length ?? 0;
    }
    await inGroups(changes, 8, async ({ id, before, patch }) => {
      // Only if nobody linked or reviewed the row since the preview was read.
      const row = client.from("orders").update(patch).eq("id", id).eq("user_id", userId).eq("review_status", before.review_status);
      const { data, error } = await (before.txn_id ? row.eq("txn_id", before.txn_id) : row.is("txn_id", null)).select("id");
      if (error) throw new Error(`Stopped while correcting: ${error.message}. The backup lists every earlier value.`);
      if (data?.length) done.changed++; else done.skippedBecauseChangedMeanwhile++;
    });
  }
  console.log(JSON.stringify({ mode: apply ? "applied" : "dry-run", fingerprint, mailsRead: saved.length, downloadedRead: extra.length, ordersRead: stored.length,
    toAdd: plan.inserts.length, addedWithItems: plan.inserts.filter(i => i.items?.length).length,
    addBySource: count(plan.inserts.map(i => i.source ?? "?")), addByYear: count(plan.inserts.map(i => i.order_at.slice(0, 4))),
    toCorrect: plan.updates.length, correctedFields: count(plan.updates.flatMap(u => Object.keys(u.patch))), neverPurchases: plan.notPurchases.length,
    linkedNow: linked(workflow.orders), linkedAfterSync: linked(forecast.orders), linkForecast: forecast.stats,
    ...(apply ? done : {}) }, null, 2));
}
main().catch(error => { console.error(error instanceof Error ? error.message : "Repair failed."); process.exitCode = 1; });
