import { beforeEach, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
const hooks=vi.hoisted(()=>({cursor:0,refCursor:0,values:[] as unknown[],refs:[] as {current:unknown}[]}));
const refresh=vi.hoisted(()=>({orders:vi.fn(),transactions:vi.fn()}));
vi.mock("react",async original=>({...await original<typeof import("react")>(),
  useState(initial:unknown){const i=hooks.cursor++;if(!(i in hooks.values))hooks.values[i]=initial;return[hooks.values[i],(next:unknown)=>{hooks.values[i]=typeof next==="function"?(next as (v:unknown)=>unknown)(hooks.values[i]):next;}];},
  useRef(initial:unknown){const i=hooks.refCursor++;return hooks.refs[i]??(hooks.refs[i]={current:initial});},
  useMemo:(fn:()=>unknown)=>fn(),useEffect:()=>{},useCallback:(fn:unknown)=>fn,
}));
vi.mock("@/lib/orders-cache",()=>({refreshOrdersAll:refresh.orders}));
vi.mock("@/lib/transactions-cache",()=>({refreshTransactionsAll:refresh.transactions}));
import ReviewTab from "./ReviewTab";
type Node=ReactElement<Record<string,unknown>>;
function nodes(value:unknown):Node[]{if(Array.isArray(value))return value.flatMap(nodes);if(!value||typeof value!=="object"||!("props"in value))return[];const n=value as Node;return[n,...nodes(n.props.children)];}
const render=()=>{hooks.cursor=0;hooks.refCursor=0;return ReviewTab({});};
const button=(name:string)=>nodes(render()).find(n=>n.type==="button"&&n.props.children===name)!;
const seed={id:"synthetic-order",source:"generic",kind:"order",merchant_name:"Synthetic merchant",order_ref:null,total_amount:100,order_at:"2026-11-01T12:00:00Z",items:[],review_status:"pending",match_confidence:"medium",txn:{id:"t",amount_inr:100,merchant:"Synthetic",txn_at:"2026-11-01T12:00:00Z",card_last4:"1234"}};
beforeEach(()=>{hooks.values=[];hooks.refs=[];hooks.values[1]=[seed];hooks.values[2]=false;vi.clearAllMocks();});
it("a failed save leaves the match visible and shows a retryable error",async()=>{
  vi.stubGlobal("fetch",vi.fn(async()=>({ok:false,status:500,json:async()=>({})})));
  (button("Approve").props.onClick as ()=>void)();
  await vi.waitFor(()=>expect(hooks.values[4]).toBeNull());
  expect(hooks.values[1]).toEqual([seed]);expect(hooks.values[10]).toContain("Couldn't save");
  vi.unstubAllGlobals();
});
it("double clicks submit only once and success refreshes both ledgers",async()=>{
  let finish:((v:unknown)=>void)|undefined;
  const fetch=vi.fn(()=>new Promise(resolve=>{finish=resolve;}));vi.stubGlobal("fetch",fetch);
  const click=button("Approve").props.onClick as ()=>void;click();click();expect(fetch).toHaveBeenCalledTimes(1);
  finish!({ok:true,json:async()=>({ok:true})});
  await vi.waitFor(()=>expect(hooks.values[4]).toBeNull());
  expect(hooks.values[1]).toEqual([]);expect(refresh.orders).toHaveBeenCalledTimes(1);expect(refresh.transactions).toHaveBeenCalledTimes(1);
  vi.unstubAllGlobals();
});
