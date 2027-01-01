import { expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readOrderWorkflow, reconcileOrderWorkflow, prepareOrderWorkflow } from "./order-workflow-store";

function fake(pages: Record<string, Record<string, unknown>[]>, fail?: { table: string; from: number }, rpcError?: string) {
  const calls: { table: string; from: number }[] = [];
  const rpc = vi.fn(async () => ({ data: null, error: rpcError ? { message: rpcError } : null }));
  const client = { rpc, from(table: string) {
    const q = { select: () => q, eq: () => q, order: () => q, async range(from: number, to: number) {
      calls.push({ table, from });
      return fail?.table === table && fail.from === from ? { data: null, error: { message: "Synthetic page failure" } }
        : { data: (pages[table] ?? []).slice(from, to + 1), error: null };
    } }; return q;
  } } as unknown as SupabaseClient;
  return { client, calls, rpc };
}
it("reads every page and never silently returns a partial ledger", async () => {
  const data = Array.from({length:1001}, (_,i) => ({id:`synthetic-${i}`,amount_inr:"12.50"}));
  const good = fake({transactions:data});
  expect((await readOrderWorkflow(good.client,"synthetic-user")).txns).toHaveLength(1001);
  expect(good.calls).toContainEqual({table:"transactions",from:1000});
  const bad = fake({transactions:data},{table:"transactions",from:1000});
  await expect(reconcileOrderWorkflow(bad.client,"synthetic-user")).rejects.toThrow("Synthetic page failure");
  expect(bad.rpc).not.toHaveBeenCalled();
});
it("a dry run cannot mutate; a stale fingerprint cannot apply", async () => {
  const f = fake({});
  await reconcileOrderWorkflow(f.client,"synthetic-user",false);
  expect(f.rpc).not.toHaveBeenCalled();
  await expect(reconcileOrderWorkflow(f.client,"synthetic-user",true,"stale")).rejects.toThrow("changed since the preview");
  expect(f.rpc).not.toHaveBeenCalled();
});
it("applies once through the atomic database function and surfaces a rejected snapshot", async () => {
  const f = fake({},undefined,"Order data changed");
  await expect(reconcileOrderWorkflow(f.client,"synthetic-user")).rejects.toThrow("wasn't saved");
  expect(f.rpc).toHaveBeenCalledTimes(1);
  expect(f.rpc).toHaveBeenCalledWith("apply_order_workflow", expect.objectContaining({p_snapshot:{orders:[],vouchers:[],transactions:[]}}));
});
it("Postgres JSON key ordering does not cause perpetual voucher rewrites", () => {
  const snapshot={orders:[{id:"synthetic-order",source:"generic",kind:"order",gmail_message_id:"synthetic",merchant_name:"Instamart",order_ref:null,total_amount:100,card_paid_amount:null,voucher_paid_amount:null,voucher_brand_key:null,payment_evidence:null,order_at:"2026-11-10T12:00:00Z",items:[{name:"Synthetic"}],txn_id:null,review_status:"unmatched",match_confidence:null,duplicate_of:null,voucher_draws:[{evidence:"inferred_fifo",amount:100,voucherId:"synthetic-voucher",cardTxnId:null}]}],vouchers:[{id:"synthetic-voucher",gmail_message_id:"voucher-mail",brand_key:"swiggy",face_value:100,purchased_at:"2026-11-01T12:00:00Z",txn_id:null,match_confidence:null}],txns:[]};
  expect(prepareOrderWorkflow({ ...snapshot, bookings: [], databaseSnapshot: { orders:snapshot.orders, vouchers:snapshot.vouchers, transactions:[] } } as Parameters<typeof prepareOrderWorkflow>[0]).orderWrites).toEqual([]);
});
