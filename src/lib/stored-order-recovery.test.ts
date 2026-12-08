import { expect, it } from "vitest";
import { recoverableStoredOrders, type StoredReceipt } from "./stored-order-recovery";
const mail:StoredReceipt={user_id:"synthetic-user",gmail_message_id:"synthetic-mail",raw_from:"noreply@swiggy.in",raw_subject:"Your Swiggy Instamart order was delivered",raw_body:"Order id: 12345678 Order Items 1 x Synthetic oats ₹100.00 Order Summary Grand Total ₹110.00",internal_date:Date.parse("2026-11-01T12:00:00Z")};
it("recovers a stored receipt once, preserving its original date and never replacing existing rows",()=>{
  expect(recoverableStoredOrders([mail,mail],new Set(),"synthetic-user")).toHaveLength(1);
  expect(recoverableStoredOrders([mail],new Set(),"synthetic-user")[0].order_at).toBe("2026-11-01T12:00:00.000Z");
  expect(recoverableStoredOrders([mail],new Set([mail.gmail_message_id]),"synthetic-user")).toEqual([]);
});
it("rejects another account, invalid dates and lookalike senders",()=>{
  for(const patch of [{user_id:"other"},{internal_date:"bad"},{raw_from:"noreply@swiggy.in.attacker.example"}])
    expect(recoverableStoredOrders([{...mail,...patch}],new Set(),"synthetic-user")).toEqual([]);
});
