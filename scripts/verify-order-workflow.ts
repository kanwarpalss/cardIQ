/** Validate migration 026 with real snapshots and deliberate stale data.
 * Default probes are read-only (p_dry_run=true). --prove-rollback additionally
 * attempts two updates inside ONE deliberately failing transaction, then
 * checks the first update did not persist. No fake rows are inserted.
 */
import { config } from "dotenv";
import { createClient } from "@supabase/supabase-js";
import { readOrderWorkflow } from "../src/lib/order-workflow-store";
config({path:".env.local"});
async function main(){
  const client=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.SUPABASE_SERVICE_ROLE_KEY!,{auth:{persistSession:false}});
  const {data:users,error:userError}=await client.from("user_settings").select("user_id").limit(2);
  if(userError||users?.length!==1)throw new Error("Choose a single-account verification environment.");
  const userId=users[0].user_id;
  if(process.argv.includes("--expect-busy")){
    // Run alongside a separate transaction briefly holding a table write lock.
    await new Promise(resolve=>setTimeout(resolve,2000));
    const started=Date.now();
    const busy=await client.rpc("apply_order_workflow",{p_user_id:userId,p_snapshot:{},p_order_changes:[],p_voucher_changes:[],p_dry_run:true});
    if(busy.error?.code!=="55P03"||Date.now()-started>4000)throw new Error(`Busy-ledger probe: expected lock conflict, got ${busy.error?.code??"success"} after ${Date.now()-started}ms.`);
    console.log("PASS: concurrent writer makes matching refuse promptly; no writes or lock wait.");
    return;
  }
  const {databaseSnapshot}=await readOrderWorkflow(client,userId);
  const params={p_user_id:userId,p_snapshot:databaseSnapshot,p_order_changes:[] as unknown[],p_voucher_changes:[],p_dry_run:true};
  const good=await client.rpc("apply_order_workflow",params);
  if(good.error||good.data?.preview!==true)throw new Error(`Valid snapshot was refused: ${good.error?.message??"wrong response"}`);
  const stale=structuredClone(databaseSnapshot);
  if(stale.orders.length)stale.orders[0].merchant_name="deliberately stale verification snapshot";
  else stale.orders.push({id:"00000000-0000-0000-0000-000000000000"});
  const bad=await client.rpc("apply_order_workflow",{...params,p_snapshot:stale});
  if(!bad.error||!/changed|snapshot/i.test(bad.error.message))throw new Error("The stale-snapshot guard failed to detect deliberately changed data.");
  console.log("PASS: complete real snapshot accepted; deliberately stale snapshot rejected before writes.");
  const incomplete=structuredClone(databaseSnapshot);
  incomplete.orders=incomplete.orders.map(o=>({id:o.id}));
  const partial=await client.rpc("apply_order_workflow",{...params,p_snapshot:incomplete});
  if(!partial.error||!/complete.*snapshot/i.test(partial.error.message))throw new Error("ID-only snapshots bypassed the full-evidence guard.");
  const wrongOwner=await client.rpc("apply_order_workflow",{...params,p_user_id:"00000000-0000-0000-0000-000000000000"});
  if(!wrongOwner.error)throw new Error("An unrelated account accepted this account's snapshot.");
  console.log("PASS: incomplete and wrong-account snapshots rejected.");

  if(process.argv.includes("--prove-rollback")){
    const fresh=await readOrderWorkflow(client,userId);
    const target=fresh.orders.find(o=>o.review_status==="pending"&&!o.duplicate_of);
    if(!target)throw new Error("No pending order available for the rollback probe; no updates attempted.");
    const failure=await client.rpc("apply_order_workflow",{...params,p_snapshot:fresh.databaseSnapshot,p_dry_run:false,p_order_changes:[
      {id:target.id,patch:{review_status:"confirmed"}},
      {id:target.id,patch:{txn_id:"deliberately-invalid-uuid"}},
    ]});
    if(!failure.error||failure.error.code!=="22P02")throw new Error("Expected invalid-UUID transaction failure did not occur. Inspect the target order immediately.");
    const {data:after,error}=await client.from("orders").select("review_status,txn_id").eq("user_id",userId).eq("id",target.id).single();
    if(error||after.review_status!==target.review_status||after.txn_id!==target.txn_id)throw new Error("Rollback check failed: the original review state or charge changed.");
    console.log("PASS: a later write failure rolled back the earlier approval; original review and charge are unchanged.");
    for(const patch of [
      {txn_id:"00000000-0000-0000-0000-000000000000"},
      {duplicate_of:target.id},
      {voucher_draws:[{voucherId:"00000000-0000-0000-0000-000000000000",amount:1,cardTxnId:null}]},
    ]){
      const now=await readOrderWorkflow(client,userId);
      const invalid=await client.rpc("apply_order_workflow",{...params,p_snapshot:now.databaseSnapshot,p_dry_run:false,p_order_changes:[{id:target.id,patch}]});
      if(!invalid.error)throw new Error("An invalid relationship was accepted; inspect target immediately.");
    }
    console.log("PASS: missing charge, self-duplicate and missing voucher references rejected.");
  }
}
main().catch(error=>{console.error(error instanceof Error?error.message:"Workflow verification failed.");process.exitCode=1;});
