import { parseOrderEmail } from "./parsers/orders/registry";
import { normalizeBrand } from "./voucher-bridge";

export type StoredReceipt = { user_id: string; gmail_message_id: string; raw_from: string | null; raw_subject: string | null; raw_body: string | null; internal_date: number | string | null };
/** Reparse cached receipt bodies, never re-fetch Gmail or overwrite an order. */
export function recoverableStoredOrders(mails: StoredReceipt[], existingMessageIds: ReadonlySet<string>, userId: string) {
  const seen = new Set(existingMessageIds);
  return [...mails].sort((a,b)=>a.gmail_message_id.localeCompare(b.gmail_message_id)).flatMap(mail=>{
    if(mail.user_id!==userId || seen.has(mail.gmail_message_id)) return [];
    const from=mail.raw_from??"";
    const address=/<([^<>\s]+@[^<>\s]+)>/.exec(from)?.[1]??from.trim();
    if(!/^[^@\s]+@(?:swiggy|instamart)\.in$/i.test(address)) return [];
    const stamp=mail.internal_date==null?NaN:Number(mail.internal_date);
    if(!Number.isFinite(stamp)||stamp<=0||!Number.isFinite(new Date(stamp).getTime()))return [];
    const p=parseOrderEmail(from,mail.raw_subject??"",mail.raw_body??"","");
    if(!p || p.kind!=="order" || !p.order_ref || !Number.isFinite(p.total_amount) || !(p.total_amount!>0) || !p.items.length)return [];
    seen.add(mail.gmail_message_id);
    return [{user_id:userId,gmail_message_id:mail.gmail_message_id,source:p.source,kind:p.kind,
      order_ref:p.order_ref,merchant_name:p.merchant_name??null,total_amount:p.total_amount!,order_at:new Date(stamp).toISOString(),items:p.items,
      card_paid_amount:p.card_paid_amount??null,voucher_paid_amount:p.voucher_paid_amount??null,
      voucher_brand_key:p.voucher_brand?normalizeBrand(p.voucher_brand):null,payment_evidence:p.voucher_paid_amount!=null&&p.voucher_paid_amount>0?"email":null,
      raw_subject:mail.raw_subject??""}];
  });
}
