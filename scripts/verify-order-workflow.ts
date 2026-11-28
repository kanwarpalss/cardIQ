/** Validate migration 025 with real snapshots and deliberate stale data.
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
  }
}
main().catch(error=>{console.error(error instanceof Error?error.message:"Workflow verification failed.");process.exitCode=1;});
