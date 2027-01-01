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
        : { data: (pages[table] ?? []).slice(from, to + 1), count: from === 0 ? (pages[table] ?? []).length : null, error: null };
    } }; return q;
  } } as unknown as SupabaseClient;
  return { client, calls, rpc };
}
const charge = { id: "synthetic-charge", amount_inr: 100, txn_at: "2026-11-08T12:00:00Z", merchant: "Swiggy", txn_type: "debit" };
const receipt = {
  id: "synthetic-receipt", source: "swiggy", kind: "order", gmail_message_id: "synthetic-mail",
  merchant_name: "Swiggy", total_amount: 100, order_at: charge.txn_at, items: [{ name: "Synthetic item" }],
  txn_id: null, review_status: "unmatched", voucher_draws: [],
};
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
  const lastCharge = { ...charge, amount_inr: 900 };
  const transactions = Array.from({ length: 1000 }, (_, i) => ({ ...charge, id: `other-${i}`, amount_inr: 500 }));
  transactions.push(lastCharge);
  const f = fake({ orders: [receipt], transactions }, undefined, "Order data changed");
  await reconcileOrderWorkflow(f.client, "synthetic-user");
  expect(f.rpc).not.toHaveBeenCalled();

  lastCharge.amount_inr = 100;
  await expect(reconcileOrderWorkflow(f.client, "synthetic-user")).rejects.toThrow("wasn't saved");
  f.rpc.mockResolvedValueOnce({ data: null, error: null });
  await reconcileOrderWorkflow(f.client, "synthetic-user");
  expect(f.rpc).toHaveBeenCalledTimes(2);
  expect(f.rpc).toHaveBeenLastCalledWith("apply_order_workflow", expect.objectContaining({
    p_order_changes: [{ id: receipt.id, patch: expect.objectContaining({ txn_id: charge.id }) }],
    p_voucher_changes: [],
  }));
});
it("skips a no-op plan but still saves a voucher-only funding link", async () => {
  const empty = fake({}, undefined, "Empty writes must not reach the database");
  await reconcileOrderWorkflow(empty.client, "synthetic-user");
  expect(empty.rpc).not.toHaveBeenCalled();

  const voucher = { id: "synthetic-voucher", gmail_message_id: "voucher-mail", brand_key: "swiggy", face_value: 100,
    purchased_at: charge.txn_at, txn_id: null };
  const funded = fake({ vouchers: [voucher], transactions: [{ ...charge, merchant: "GYFTR VIA SMARTBUY" }] });
  await reconcileOrderWorkflow(funded.client, "synthetic-user");
  expect(funded.rpc).toHaveBeenCalledWith("apply_order_workflow", expect.objectContaining({
    p_order_changes: [],
    p_voucher_changes: [{ id: voucher.id, patch: expect.objectContaining({ txn_id: charge.id }) }],
  }));
});
it("Postgres JSON key ordering does not cause perpetual voucher rewrites", () => {
  const snapshot={orders:[{id:"synthetic-order",source:"generic",kind:"order",gmail_message_id:"synthetic",merchant_name:"Instamart",order_ref:null,total_amount:100,card_paid_amount:null,voucher_paid_amount:null,voucher_brand_key:null,payment_evidence:null,order_at:"2026-11-10T12:00:00Z",items:[{name:"Synthetic"}],txn_id:null,review_status:"unmatched",match_confidence:null,duplicate_of:null,voucher_draws:[{evidence:"inferred_fifo",amount:100,voucherId:"synthetic-voucher",cardTxnId:null}]}],vouchers:[{id:"synthetic-voucher",gmail_message_id:"voucher-mail",brand_key:"swiggy",face_value:100,purchased_at:"2026-11-01T12:00:00Z",txn_id:null,match_confidence:null}],txns:[]};
  expect(prepareOrderWorkflow({ ...snapshot, bookings: [], databaseSnapshot: { orders:snapshot.orders, vouchers:snapshot.vouchers, transactions:[] } } as Parameters<typeof prepareOrderWorkflow>[0]).orderWrites).toEqual([]);
});
