/** Synthetic multi-connection PostgreSQL test. Requires scratch-installed
 * embedded-postgres@17.12.0-beta.19 via CARDIQ_PG_TEST_MODULE. No production access. */
import {createRequire} from 'node:module';
import {readFile,mkdtemp} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
const postgresPackage=createRequire(import.meta.url)(process.env.CARDIQ_PG_TEST_MODULE??'embedded-postgres');
const EmbeddedPostgres=postgresPackage.default??postgresPackage;
const folder=await mkdtemp('/private/tmp/cardiq-pg-');
const server=new EmbeddedPostgres({databaseDir:folder,port:54961,user:'postgres',password:randomUUID(),persistent:true,postgresFlags:['-h','127.0.0.1','-k',folder],onLog:()=>{},onError:()=>{}});
const connections=[];
try{
  await server.initialise();await server.start();
  const a=server.getPgClient(),b=server.getPgClient();connections.push(a,b);await a.connect();await b.connect();
  const fixture=await readFile(new URL('./verify-order-workflow-isolated.mjs',import.meta.url),'utf8');
  const schema=fixture.split('await db.exec(`')[1].split('`);')[0];
  await a.query(schema);await a.query(await readFile(new URL('../supabase/migrations/026_atomic_order_workflow.sql',import.meta.url),'utf8'));
  await a.query(`insert into orders(id,user_id,review_status)values('00000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','pending')`);
  await b.query('set role service_role');
  const snapshot={};
  for(const table of ['orders','vouchers','transactions'])snapshot[table]=(await b.query(`select to_jsonb(t)-'user_id'-'matched_at' row from ${table} t`)).rows.map(x=>x.row);
  const call=()=>b.query("select apply_order_workflow('10000000-0000-0000-0000-000000000001',$1,'[]','[]',true)",[JSON.stringify(snapshot)]);
  for(const statement of ['lock table orders in row exclusive mode','select id from orders for update']){
    await a.query('begin');await a.query(statement);
    const started=Date.now();await assert.rejects(call(),e=>e.code==='55P03');assert.ok(Date.now()-started<1000);
    await a.query('rollback');
    console.log('PASS immediate rollback on concurrent '+statement);
  }
  // Table lock acquired by the RPC excludes inserts, updates and deletes,
  // while SELECTs remain usable. A local statement timeout bounds each probe.
  await a.query('begin;lock table orders,vouchers,transactions in share row exclusive mode');
  await b.query("set statement_timeout='150ms'");
  for(const mutation of ["insert into orders(id)values('00000000-0000-0000-0000-000000000002')","update orders set review_status='confirmed'","delete from orders"]){
    await assert.rejects(()=>b.query(mutation),e=>e.code==='57014');console.log('PASS RPC lock excludes '+mutation.split(' ')[0]);
  }
  assert.equal((await b.query('select count(*)::int n from orders')).rows[0].n,1);
  await a.query('rollback');
  assert.equal((await b.query('select review_status from orders')).rows[0].review_status,'pending');
  console.log('PASS reads remain available; no probe mutation persisted; no production connection used.');
}finally{
  await Promise.allSettled(connections.map(c=>c.end()));await server.stop();
}
