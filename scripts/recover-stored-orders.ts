/** Restore missing Swiggy/Instamart orders from cached receipt bodies. No Gmail.
 * Read-only unless --apply --expect=<preview fingerprint> are both supplied.
 * Existing orders (and all manual decisions) are never overwritten.
 */
import { config } from "dotenv";
import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { recoverableStoredOrders, type StoredReceipt } from "../src/lib/stored-order-recovery";
import { readOrderWorkflow } from "../src/lib/order-workflow-store";
import { planOrderWorkflow, type WorkflowOrder } from "../src/lib/order-workflow";
config({path:".env.local"});
async function main(){
  const client=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.SUPABASE_SERVICE_ROLE_KEY!,{auth:{persistSession:false}});
  const {data:users,error:userError}=await client.from("user_settings").select("user_id").limit(2);
  if(userError||users?.length!==1)throw new Error("Recovery requires exactly one account; no records have been changed.");
  const userId=users[0].user_id;
  const mails:StoredReceipt[]=[];const ids=new Set<string>();
  for(let from=0;;from+=500){
    const {data,error}=await client.from("gmail_seen_messages").select("user_id,gmail_message_id,raw_from,raw_subject,raw_body,internal_date").eq("user_id",userId)
      .or("raw_from.ilike.%@swiggy.in%,raw_from.ilike.%@instamart.in%")
      .order("gmail_message_id").range(from,from+499);
    if(error)throw error;mails.push(...data as StoredReceipt[]);if(data.length<500)break;
  }
  for(let from=0;;from+=1000){
    const {data,error}=await client.from("orders").select("gmail_message_id").eq("user_id",userId).order("id").range(from,from+999);
    if(error)throw error;for(const o of data)ids.add(o.gmail_message_id);if(data.length<1000)break;
  }
  const rows=recoverableStoredOrders(mails,ids,userId);
  const snapshot=await readOrderWorkflow(client,userId);
  const forecast=planOrderWorkflow({...snapshot, orders:[...snapshot.orders,...rows.map(r=>({...r,id:`recovery:${r.gmail_message_id}`,txn_id:null,review_status:"unmatched",match_confidence:null,duplicate_of:null,voucher_draws:[]})) as WorkflowOrder[]]});
  const fingerprint=createHash("sha256").update(JSON.stringify(rows)).digest("hex");
  const apply=process.argv.includes("--apply");
  let inserted=0;
  if(apply){
    const expected=process.argv.find(a=>a.startsWith("--expect="))?.slice(9);
    if(expected!==fingerprint)throw new Error("Recovery preview changed or was not supplied. Run a fresh dry run first.");
    for(let i=0;i<rows.length;i+=100){
      const {data,error}=await client.from("orders").upsert(rows.slice(i,i+100),{onConflict:"user_id,gmail_message_id",ignoreDuplicates:true}).select("id");
      if(error)throw new Error(`Recovery stopped: ${error.message}. Earlier batches may be saved; a fresh preview safely skips them.`);
      inserted+=(data??[]).length;
    }
  }
  const byBrand:Record<string,number>={},byYear:Record<string,number>={};
  for(const r of rows){const brand=r.merchant_name==="Instamart"?"Instamart":"Swiggy";byBrand[brand]=(byBrand[brand]??0)+1;const year=r.order_at.slice(0,4);byYear[year]=(byYear[year]??0)+1;}
  console.log(JSON.stringify({mode:apply?"applied":"dry-run",fingerprint,cachedReceiptsRead:mails.length,recoverable:rows.length,inserted:apply?inserted:null,byBrand,byYear,
    receiptCardPayments:rows.filter(r=>(r.card_paid_amount??0)>0).length,receiptVoucherPayments:rows.filter(r=>(r.voucher_paid_amount??0)>0).length,
    unknownPayment:rows.filter(r=>r.card_paid_amount==null&&r.voucher_paid_amount==null).length,
    associationForecast:forecast.stats,
    note:"No mail downloaded. No existing order or review decision overwritten. Forecast uses temporary planning identifiers; after recovery run sync-orders-offline for an exact persisted association preview."},null,2));
}
main().catch(error=>{console.error(error instanceof Error?error.message:"Recovery failed.");process.exitCode=1;});
