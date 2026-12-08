/** Isolated synthetic PostgreSQL checks. Install @electric-sql/pglite@0.6.2 in
 * scratch space, then point CARDIQ_SQL_TEST_MODULE at that package directory.
 * Never connects to Supabase. Optional CARDIQ_SQL_MIGRATION proves old-code failures. */
import {createRequire} from 'node:module';
const {PGlite}=createRequire(import.meta.url)(process.env.CARDIQ_SQL_TEST_MODULE ?? '@electric-sql/pglite');
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const db=new PGlite();
const u='10000000-0000-0000-0000-000000000001',foreign='20000000-0000-0000-0000-000000000001';
const id=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;
create function auth.role() returns text language sql stable as $$select current_user::text$$;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table orders(id uuid primary key,user_id uuid,source text,kind text,gmail_message_id text,merchant_name text,order_ref text,total_amount numeric,card_paid_amount numeric,voucher_paid_amount numeric,voucher_brand_key text,payment_evidence text,order_at timestamptz,items jsonb,txn_id uuid,review_status text,match_confidence text,duplicate_of uuid,voucher_draws jsonb,matched_at timestamptz);
create table vouchers(id uuid primary key,user_id uuid,gmail_message_id text,brand_key text,face_value numeric,purchased_at timestamptz,txn_id uuid,match_confidence text,matched_at timestamptz);
create table transactions(id uuid primary key,user_id uuid,amount_inr numeric,txn_at timestamptz,merchant text,txn_type text);
grant usage on schema auth,public to authenticated,service_role;
grant execute on function auth.uid() to authenticated,service_role;
grant select,update,insert,delete on orders,vouchers,transactions to authenticated,service_role;
alter table orders enable row level security;alter table vouchers enable row level security;alter table transactions enable row level security;
create policy own on orders to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
create policy own on vouchers to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
create policy own on transactions to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());`);
await db.exec(await readFile(process.env.CARDIQ_SQL_MIGRATION ?? new URL('../supabase/migrations/026_atomic_order_workflow.sql',import.meta.url),'utf8'));
for(const [user,offset] of [[u,0],[foreign,100]]){
  for(let n=1;n<=2;n++)await db.query(`insert into orders values($1,$2,'generic','order',$3,'Synthetic','$3',1000,null,null,null,null,'2026-11-08T12:00:00Z','[{"name":"Synthetic item"}]',null,'pending',null,null,'[]',null)`,[id(n+offset),user,`mail${n+offset}`]);
  for(let n=1;n<=2;n++)await db.query(`insert into vouchers values($1,$2,'batch-a','swiggy',1000,'2026-11-01T12:00:00Z',null,null,null)`,[id(n+10+offset),user]);
  await db.query(`insert into transactions values($1,$2,1000,'2026-11-08T12:00:00Z','GYFTR','debit')`,[id(21+offset),user]);
}
await db.exec(`set role authenticated;select set_config('request.jwt.claim.sub','${u}',false)`);
async function snapshot(){const r={};for(const table of ['orders','vouchers','transactions'])r[table]=(await db.query(`select to_jsonb(t)-'user_id'-'matched_at' row from ${table} t order by id`)).rows.map(x=>x.row);return r;}
async function rpc(changes=[],vouchers=[],s,preview=false){return db.query('select apply_order_workflow($1,$2,$3,$4,$5) result',[u,JSON.stringify(s??await snapshot()),JSON.stringify(changes),JSON.stringify(vouchers),preview]);}
let passed=0;
async function test(name,f){await db.exec('begin');try{await f();passed++;console.log('PASS',name);}finally{await db.exec('rollback');}}
async function fails(f,pattern){await assert.rejects(f,pattern);}
await test('full authenticated/RLS snapshot and own charge accepted',async()=>{await rpc([{id:id(1),patch:{txn_id:id(21),review_status:'confirmed'}}]);assert.equal((await snapshot()).orders[0].txn_id,id(21));});
await test('ID-only snapshot refused',async()=>{const s=await snapshot();s.orders=s.orders.map(o=>({id:o.id}));await fails(()=>rpc([],[],s,true),/complete.*snapshot/);});
await test('appended item in actual row invalidates old snapshot',async()=>{const s=await snapshot();await db.query(`update orders set items=items || '[{"name":"later"}]'::jsonb where id=$1`,[id(1)]);await fails(()=>rpc([],[],s,true),/data changed/);});
for(const [name,patch] of [['foreign charge',{txn_id:id(121)}],['foreign duplicate',{duplicate_of:id(101)}],['self duplicate',{duplicate_of:id(1)}],['foreign voucher',{voucher_draws:[{voucherId:id(111),amount:1,cardTxnId:null}]}]])await test(name+' refused',()=>fails(()=>rpc([{id:id(1),patch}]),/ownership|account|invalid|incompatible/));
for(const amount of ['NaN','Infinity',-1,0,1.001,'2'])await test('malformed draw '+String(amount)+' refused',()=>fails(()=>rpc([{id:id(1),patch:{voucher_draws:[{voucherId:id(11),amount,cardTxnId:null}]}}]),/invalid/));
await test('unchanged600 plus proposed500 cannot overdraw1000',async()=>{await db.query(`update orders set voucher_draws=$1 where id=$2`,[JSON.stringify([{voucherId:id(11),amount:600,cardTxnId:null}]),id(1)]);await fails(()=>rpc([{id:id(2),patch:{voucher_draws:[{voucherId:id(11),amount:500,cardTxnId:null}]}}]),/overdrawn/);});
await test('one issuance batch may share funding',()=>rpc([],[{id:id(11),patch:{txn_id:id(21)}},{id:id(12),patch:{txn_id:id(21)}}]));
await test('different issuance batches cannot share funding',async()=>{await db.query(`update vouchers set gmail_message_id='separate-batch' where id=$1`,[id(12)]);await fails(()=>rpc([],[{id:id(11),patch:{txn_id:id(21)}},{id:id(12),patch:{txn_id:id(21)}}]),/Separate voucher/);});
await test('rejected decisions cannot be rematched',async()=>{await db.query(`update orders set review_status='rejected' where id=$1`,[id(1)]);await fails(()=>rpc([{id:id(1),patch:{txn_id:id(21),review_status:'confirmed'}}]),/rejected/);});
await test('manual evidence cannot be rewritten',async()=>{await db.query(`update orders set payment_evidence='manual',voucher_paid_amount=500 where id=$1`,[id(1)]);await fails(()=>rpc([{id:id(1),patch:{voucher_paid_amount:600}}]),/Manual/);});
// The RPC statement alone must roll back its first update after a later error.
const before=await snapshot();
await fails(()=>rpc([{id:id(1),patch:{review_status:'confirmed'}},{id:id(2),patch:{txn_id:'invalid-uuid'}}]),/uuid/);
assert.deepEqual(await snapshot(),before);passed++;console.log('PASS late error rolls back earlier patch');
await db.exec('reset role;set role anon');
await fails(()=>rpc([],[],before,true),/permission denied/);passed++;console.log('PASS anonymous execution denied');
console.log(`${passed} isolated PostgreSQL guards passed; no production connection or data used.`);
await db.close();

