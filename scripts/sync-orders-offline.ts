/** Reconcile stored orders → card charges → voucher funding. No Gmail calls.
 * Read-only by default. Apply requires the fingerprint printed by a dry run:
 * npx tsx scripts/sync-orders-offline.ts --apply --expect=<fingerprint>
 * --user=<id> is required only when the database has multiple users.
 */
import { config } from "dotenv";
import { createClient } from "@supabase/supabase-js";
import { reconcileOrderWorkflow } from "../src/lib/order-workflow-store";
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
config({ path: ".env.local" });

async function main() {
  const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  const apply = process.argv.includes("--apply");
  const expected = process.argv.find(a => a.startsWith("--expect="))?.slice(9);
  if (apply && !expected) throw new Error("Run a dry run first, then supply its --expect fingerprint to apply that exact preview.");
  let userId = process.argv.find(a => a.startsWith("--user="))?.slice(7);
  if (!userId) {
    const { data, error } = await client.from("user_settings").select("user_id").limit(2);
    if (error) throw error;
    if (data?.length !== 1) throw new Error("Choose the intended account with --user=<id>; no data has been changed.");
    userId = data[0].user_id;
  }
  if (apply) {
    const preview=await reconcileOrderWorkflow(client,userId!,false,expected);
    const folder=join(homedir(),".cardiq-backups");
    await mkdir(folder,{recursive:true,mode:0o700});
    await writeFile(join(folder,`order-workflow-${new Date().toISOString().replace(/:/g,"-")}.json`),JSON.stringify({fingerprint:preview.fingerprint,orders:preview.orderWrites,vouchers:preview.voucherWrites}),{mode:0o600,flag:"wx"});
  }
  const plan = await reconcileOrderWorkflow(client, userId!, apply, expected);
  console.log(JSON.stringify({ mode: apply ? "applied" : "dry-run", fingerprint: plan.fingerprint,
    ordersRead: plan.orders.length, vouchersRead: plan.vouchers.length,
    orderWrites: plan.orderWrites.length, voucherWrites: plan.voucherWrites.length, ...plan.stats,
    changes: plan.orderWrites.map(w => ({ id: w.id, fields: Object.keys(w.patch),
      beforeStatus: w.before.review_status, afterStatus: w.patch.review_status ?? w.before.review_status,
      source: w.before.source, date: w.before.order_at.slice(0, 10) })),
  }, null, 2));
}
main().catch(error => { console.error(error instanceof Error ? error.message : "Reconciliation failed."); process.exitCode = 1; });
