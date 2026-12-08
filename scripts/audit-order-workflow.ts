/** Read-only integrity/coverage audit. --snapshot backs up non-secret workflow
 * rows privately. --compare=<backup> checks preserved manual/rejected decisions. */
import {config} from "dotenv";
import {createClient} from "@supabase/supabase-js";
import {readOrderWorkflow} from "../src/lib/order-workflow-store";
import {planOrderWorkflow} from "../src/lib/order-workflow";
import {isOrderTxnPairCompatible} from "../src/lib/order-match";
import {isObsoleteAmazonDeliveryOrder} from "../src/lib/imports/order-upload";
import {importedOrderCoverage} from "../src/lib/order-coverage";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {homedir} from "node:os";
import {join} from "node:path";
import {isDeepStrictEqual} from "node:util";
config({path:".env.local"});
async function main(){
  const client=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.SUPABASE_SERVICE_ROLE_KEY!,{auth:{persistSession:false}});
  const {data:users,error}=await client.from("user_settings").select("user_id").limit(2);
  if(error||users?.length!==1)throw new Error("Audit requires exactly one account.");
  const userId=users[0].user_id;
  const snapshot=await readOrderWorkflow(client,userId);
  const {orders,vouchers,txns}=snapshot;
  if(process.argv.includes("--plan")){
    const planned=planOrderWorkflow(snapshot),byId=new Map(planned.orders.map(o=>[o.id,o]));
    for(const o of orders){
      const next=byId.get(o.id)!;
      if(o.review_status==="rejected"&&!isDeepStrictEqual(o,next))throw new Error("The preview would alter a rejected decision.");
      if(o.payment_evidence!=="manual")continue;
      for(const key of ["total_amount","card_paid_amount","voucher_paid_amount","voucher_brand_key","payment_evidence","duplicate_of"] as const)
        if(!isDeepStrictEqual(o[key],next[key]))throw new Error(`The preview would alter manual ${key}.`);
      if(o.txn_id&&next.txn_id!==o.txn_id)throw new Error("The preview would move a manually assigned charge.");
      for(const draw of o.voucher_draws??[]){
        if(!next.voucher_draws?.some(d=>d.voucherId===draw.voucherId&&d.amount===draw.amount))throw new Error("The preview would move a manually allocated voucher.");
      }
    }
    console.log("PASS: planned changes preserve rejected decisions and existing manual payments, charges and voucher allocations.");
  }
  const {count:seenMessages,error:seenError}=await client.from("gmail_seen_messages").select("gmail_message_id",{count:"exact",head:true}).eq("user_id",userId);
  if(seenError)throw seenError;
  const active=orders.filter(o=>!o.duplicate_of&&!isObsoleteAmazonDeliveryOrder(o));
  const txnById=new Map(txns.map(t=>[t.id,t]));
  const voucherById=new Map(vouchers.map(v=>[v.id,v]));
  const claims=new Map<string,number>(),usage=new Map<string,number>();
  let invalidLinks=0,missingDraws=0,cardAndVoucherFunding=0,fullCardWithDraws=0;
  for(const o of active){
    if(o.txn_id){claims.set(o.txn_id,(claims.get(o.txn_id)??0)+1);const t=txnById.get(o.txn_id);if(!t||!isOrderTxnPairCompatible(o,t))invalidLinks++;if(vouchers.some(v=>v.txn_id===o.txn_id))cardAndVoucherFunding++;}
    if(o.txn_id&&!(o.voucher_paid_amount!>0)&&o.voucher_draws?.length)fullCardWithDraws++;
    for(const d of o.voucher_draws??[]){const v=voucherById.get(d.voucherId);if(!v||!Number.isFinite(d.amount)||d.amount<=0||(d.cardTxnId??null)!==(v.txn_id??null))missingDraws++;usage.set(d.voucherId,(usage.get(d.voucherId)??0)+d.amount);}
  }
  const result={orders:orders.length,vouchers:vouchers.length,transactions:txns.length,seenMessages,
    activeOrders:active.length,linked:active.filter(o=>o.txn_id).length,
    pending:active.filter(o=>o.review_status==="pending"&&o.txn_id).length,rejected:orders.filter(o=>o.review_status==="rejected").length,
    manual:orders.filter(o=>o.payment_evidence==="manual").length,
    likelyVoucher:active.filter(o=>o.voucher_draws?.some(d=>d.evidence==="inferred_fifo")).length,
    invalidLinks,sharedOrderCharges:[...claims.values()].filter(n=>n>1).length,cardAndVoucherFunding,fullCardWithDraws,
    invalidDraws:missingDraws,overdrawnVouchers:[...usage].filter(([id,n])=>n>(voucherById.get(id)?.face_value??0)+0.005).length,
    coverage:importedOrderCoverage(orders)};
  const compare=process.argv.find(a=>a.startsWith("--compare="))?.slice(10);
  if(compare){
    const before=JSON.parse(await readFile(compare,"utf8")) as {databaseSnapshot: typeof snapshot.databaseSnapshot;counts:typeof result};
    const afterById=new Map(orders.map(o=>[o.id,o]));
    for(const raw of before.databaseSnapshot.orders){
      const o=afterById.get(raw.id as string);
      if(!o)throw new Error("A pre-existing order disappeared.");
      const fields=raw.review_status==="rejected"?Object.keys(raw):raw.payment_evidence==="manual"?["total_amount","card_paid_amount","voucher_paid_amount","voucher_brand_key","payment_evidence","duplicate_of",...(raw.txn_id?["txn_id"]:[])]:[];
      for(const key of fields)if(!isDeepStrictEqual(raw[key],(o as unknown as Record<string,unknown>)[key]))throw new Error(`A protected ${key} changed.`);
      if(raw.payment_evidence==="manual")for(const draw of (raw.voucher_draws??[]) as {voucherId:string;amount:number}[])
        if(!o.voucher_draws?.some(d=>d.voucherId===draw.voucherId&&d.amount===draw.amount))throw new Error("A manually allocated voucher changed.");
    }
    if(result.transactions!==before.counts.transactions||result.seenMessages!==before.counts.seenMessages)throw new Error("Transaction/mail counts changed; inspect a concurrent live sync before interpreting recovery deltas.");
    console.log("PASS: all existing orders remain; rejected/manual decisions and transaction/mail counts agree with the private baseline.");
  }
  if(process.argv.includes("--snapshot")){
    const folder=join(homedir(),".cardiq-backups");await mkdir(folder,{recursive:true,mode:0o700});
    const path=join(folder,`order-baseline-${new Date().toISOString().replace(/:/g,"-")}.json`);
    await writeFile(path,JSON.stringify({databaseSnapshot:snapshot.databaseSnapshot,counts:result}),{mode:0o600,flag:"wx"});
    console.log(`Private baseline: ${path}`);
  }
  console.log(JSON.stringify(result,null,2));
}
main().catch(error=>{console.error(error instanceof Error?error.message:"Audit failed.");process.exitCode=1;});
