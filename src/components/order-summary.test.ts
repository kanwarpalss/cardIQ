import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {beforeEach,expect,it,vi} from "vitest";
const scenario=vi.hoisted(()=>({evidence:null as string|null,count:2, extraOrders:[] as Record<string, unknown>[]}));
vi.mock("@/lib/orders-cache",()=>({
  useOrdersAll:()=>({loading:false,error:null,data:{orders:[
    {id:"card",source:"generic",kind:"order",order_ref:null,merchant_name:"Synthetic card purchase",total_amount:100,order_at:"2026-11-01T12:00:00Z",items:[],txn_id:"txn",review_status:"confirmed",txn:{card_last4:"1234",amount_inr:100,merchant:"Synthetic card purchase",txn_at:"2026-11-01T12:00:00Z"}},
    {id:"voucher",source:"generic",kind:"order",order_ref:null,merchant_name:"Synthetic voucher purchase",total_amount:100,order_at:"2026-11-01T12:00:00Z",items:[],txn_id:null,review_status:"unmatched",txn:null,voucher_draws:scenario.evidence?[{voucherId:"test",amount:100,evidence:scenario.evidence}]:[]},
  ...Array.from({length:Math.max(0,scenario.count-2)},(_,i)=>({id:`extra-${i}`,source:"generic",kind:"order",order_ref:null,merchant_name:`Synthetic extra ${i}`,total_amount:100,order_at:"2026-11-01T12:00:00Z",items:[],txn:null})),
  ...scenario.extraOrders,
  ]}}),refreshOrdersAll:vi.fn(),
}));
import OrdersTab from "./OrdersTab";
beforeEach(()=>{scenario.count=2;scenario.evidence=null;scenario.extraOrders=[];});
it.each([null,"manual","email","inferred_fifo"])("labels the combined card/voucher count honestly for %s funding", evidence=>{
  scenario.evidence=evidence;
  const html=renderToStaticMarkup(createElement(OrdersTab));
  const tile=html.split('Card or voucher</div>')[1]?.split('</div>')[0];
  expect(tile).toBeDefined();
  expect(tile).toContain(`>${evidence?2:1}`);
  expect(html).not.toContain('Linked to a card</div>');
});

it("keeps a long Orders ledger to ten visible rows without reducing the full-history count",()=>{
  scenario.count=21;
  const html=renderToStaticMarkup(createElement(OrdersTab));
  expect(html.match(/class="order-row /g)).toHaveLength(10);
  expect(html).toContain('aria-label="Next orders page"');
  expect(html.split('All orders</div>')[1]?.split('</div>')[0]).toContain('>21');
});

it("describes each purchase by what was bought or where, even when the email headline is a delivery update", () => {
  const receipt = {
    kind: "order", source: "swiggy", total_amount: 410, txn: null, review_status: "unmatched",
    order_at: "2026-11-01T12:00:00Z", raw_subject: "Your Swiggy Gourmet order was delivered before time",
  };
  scenario.extraOrders = [
    { ...receipt, id: "item", merchant_name: " \u00a0\t", items: [{ name: " " }, { name: "Crème brûlée & tea" }] },
    { ...receipt, id: "restaurant", merchant_name: "Juniper Kitchen", items: [{ name: "Mango sorbet" }] },
    { ...receipt, id: "refund", kind: "refund", source: "amazon", merchant_name: null, items: [] },
  ];
  const html = renderToStaticMarkup(createElement(OrdersTab));
  const rows = html.match(/<button[^>]*\bclass="order-row [^>]*>[\s\S]*?<\/button>/g)!;
  expect(rows[2]).toMatch(/Swiggy[\s\S]*Crème brûlée &amp; tea[\s\S]*₹410/);
  expect(rows[3]).toContain("Juniper Kitchen");
  expect(rows[3]).not.toContain("Mango sorbet");
  expect(rows[4]).toMatch(/Amazon[\s\S]*Refund[\s\S]*₹410/);
  expect(html).not.toContain(receipt.raw_subject);
});

it("keeps real dining details and item titles without counting unnamed rows or bill labels as items", () => {
  const receipt = {
    kind: "order", total_amount: 410, txn: null, review_status: "unmatched",
    order_at: "2026-11-01T12:00:00Z",
  };
  scenario.extraOrders = [
    { ...receipt, id: "dineout", source: "swiggy", merchant_name: "Juniper Kitchen",
      raw_subject: "Swiggy Dineout Payment received for order ID: 100000000000001",
      items: [{ name: "Restaurant bill at Juniper Kitchen", price: 410 }] },
    { ...receipt, id: "legacy", source: "generic", merchant_name: "EazyDiner", raw_subject: "Order 900000012345", items: [] },
    { ...receipt, id: "amazon", source: "amazon", merchant_name: "Amazon", raw_subject: "Ordered: Desk lamp",
      items: [{ name: "Order ID: DEMO" }, { name: "Your Name. Collector’s Edition" }] },
  ];
  const html = renderToStaticMarkup(createElement(OrdersTab));
  const rows = html.match(/<button[^>]*\bclass="order-row [^>]*>[\s\S]*?<\/button>/g)!;
  expect(rows).toHaveLength(4);
  expect(rows[2]).toMatch(/Dineout[\s\S]*Juniper Kitchen[\s\S]*₹410/);
  expect(rows[2]).not.toContain("1 item");
  expect(rows[3]).toMatch(/Amazon[\s\S]*Your Name\. Collector’s Edition[\s\S]*1 item[\s\S]*₹410/);
  expect(html).not.toContain("EazyDiner");
  expect(html.split('All orders</div>')[1]?.split('</div>')[0]).toContain('>4');
  expect(html.split('Total value</div>')[1]?.split('</div>')[0]).toContain('>₹1,020');
  expect(html.split('With item detail</div>')[1]?.split('</div>')[0]).toContain('>1');
});
