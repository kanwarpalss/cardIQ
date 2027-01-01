import { beforeEach, expect, it, vi } from "vitest";
const db = vi.hoisted(() => ({ orders: [] as Record<string,unknown>[], transactions: [] as Record<string,unknown>[] }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: async () => ({data:{user:{id:"synthetic-user"}}}) }, from(table: "orders"|"transactions") {
  const filters: ((r: Record<string,unknown>)=>boolean)[] = [];
  let patch: Record<string,unknown>|null = null;
  let start = 0, end = Infinity, descending = false;
  const result = () => {
    let data = db[table].filter(r => filters.every(f=>f(r)));
    if (descending) data = [...data].sort((a,b)=>String(b.order_at).localeCompare(String(a.order_at)));
    data = data.slice(start,end+1);
    if(patch) for(const row of data) Object.assign(row,patch);
    return {data:structuredClone(data),error:null};
  };
  const q = {
    select:()=>q, update:(p:Record<string,unknown>)=>{patch=p;return q;},
    eq:(k:string,v:unknown)=>{filters.push(r=>r[k]===v);return q;},
    is:(k:string,v:unknown)=>{filters.push(r=>(r[k]??null)===v);return q;},
    not:(k:string,_op:string,v:unknown)=>{filters.push(r=>(r[k]??null)!==v);return q;},
    in:(k:string,values:unknown[])=>{filters.push(r=>values.includes(r[k]));return q;},
    like:(k:string,pattern:string)=>{filters.push(r=>String(r[k]??"").startsWith(pattern.replace(/%$/,"")));return q;},
    order:(k:string,opts?:{ascending?:boolean})=>{if(k==="order_at")descending=opts?.ascending===false;return q;},
    range:(a:number,b:number)=>{start=a;end=b;return q;}, limit:(n:number)=>{end=n-1;return q;},
    maybeSingle:async()=>{const r=result();return {...r,data:r.data[0]??null};},
    then(resolve:(r:ReturnType<typeof result>)=>unknown){return Promise.resolve(result()).then(resolve);},
  };return q;
} }) }));
import { GET, POST } from "./route";
beforeEach(()=>{
  db.orders=[{id:"o",user_id:"synthetic-user",source:"generic",kind:"order",total_amount:100,card_paid_amount:null,order_at:"2026-11-01T12:00:00Z",txn_id:"t",review_status:"pending",duplicate_of:null}];
  db.transactions=[{id:"t",user_id:"synthetic-user",amount_inr:100,txn_at:"2026-11-01T12:10:00Z",txn_type:"debit"}];
});
it("rejected history stays visible after the charge is cleared",async()=>{
  Object.assign(db.orders[0],{txn_id:null,review_status:"rejected"});
  const json=await(await GET(new Request("http://localhost/api/orders/review?status=rejected"))).json();
  expect(json.orders).toHaveLength(1);expect(json.orders[0].txn).toBeNull();
});
it("pending still excludes missing, foreign and incompatible charges",async()=>{
  for(const patch of [{amount_inr:999},{user_id:"another-user"},{txn_type:"credit"}]){
    Object.assign(db.transactions[0],patch);
    const json=await(await GET(new Request("http://localhost/api/orders/review"))).json();
    expect(json.orders).toEqual([]);expect(json.hiddenInvalid).toBe(1);
  }
});
it("approval validates the charge rather than trusting a stale row",async()=>{
  db.transactions[0].amount_inr=999;
  const response=await POST(new Request("http://localhost/api/orders/review",{method:"POST",body:JSON.stringify({id:"o",action:"approve"})}));
  expect(response.status).toBe(409);expect(db.orders[0].review_status).toBe("pending");
});
it("a processor-only charge cannot be shown or approved as a dining receipt", async () => {
  Object.assign(db.orders[0], { source: "eazydiner", merchant_name: "Juniper Kitchen" });
  db.transactions[0].merchant = "PAYU PAYMENTS";
  const response = await GET(new Request("http://localhost/api/orders/review"));
  expect((await response.json()).orders).toEqual([]);
  const approval = await POST(new Request("http://localhost/api/orders/review", {
    method: "POST", body: JSON.stringify({ id: "o", action: "approve" }),
  }));
  expect(approval.status).toBe(409);
  expect(db.orders[0].review_status).toBe("pending");
});
it("rejecting clears the card link and cannot be approved later",async()=>{
  const request=(action:string)=>new Request("http://localhost/api/orders/review",{method:"POST",body:JSON.stringify({id:"o",action})});
  expect((await POST(request("reject"))).status).toBe(200);
  expect(db.orders[0]).toMatchObject({txn_id:null,review_status:"rejected"});
  expect((await POST(request("approve"))).status).toBe(409);
});
