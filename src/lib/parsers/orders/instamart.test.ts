import { expect, it } from "vitest";
import { parseOrderEmail } from "./registry";
import { parseSwiggyOrder } from "./swiggy";
const subject="Your Swiggy Instamart order was successfully delivered";
// Synthetic receipt in the observed format; no personal address or order ID.
const body="Greetings from Swiggy Your Swiggy Instamart order id: 123456789012 was successfully delivered. Order Items 2 x Synthetic milk ₹104.00 1 x Synthetic oats ₹71.00 Order Summary Item Bill ₹175.00 Handling Fee ₹10.00 Grand Total ₹185.00";
it.each(["noreply@swiggy.in","Instamart <noreply@instamart.in>"])("reads a grocery receipt from %s without inventing its payment method", sender=>{
  const p=parseOrderEmail(sender,subject,body,"");
  expect(p).toMatchObject({source:"generic",merchant_name:"Instamart",total_amount:185,order_ref:"123456789012"});
  expect(p?.items).toHaveLength(2);expect(p?.card_paid_amount).toBeUndefined();expect(p?.voucher_paid_amount).toBeUndefined();
});
it("refuses cancellations, missing totals, empty baskets and conflicting totals",()=>{
  expect(parseOrderEmail("noreply@swiggy.in",subject.replace("delivered","cancelled"),body,"")).toBeNull();
  for(const invalid of [body.replace("Grand Total","Item Total"),body.replace(/Order Items.*Order Summary/,"Order Summary"),body+" Grand Total ₹999.00"])
    expect(parseOrderEmail("noreply@swiggy.in",subject,invalid,"")).toBeNull();
});
it("Swiggy gift card and UPI payment rows never pretend to be direct card charges",()=>{
  const text="Order ID: 123456789012 BILL DETAILS Synthetic meal x2 ₹200 Paid Via Gift Card ₹200.00";
  expect(parseSwiggyOrder("Your Swiggy order was delivered",text,"")).toMatchObject({total_amount:200,card_paid_amount:0,voucher_paid_amount:200,items:[{name:"Synthetic meal",qty:2,price:200}]});
  expect(parseSwiggyOrder("Your Swiggy order was delivered",text.replace("Gift Card","UPI"),"")).toMatchObject({total_amount:200,card_paid_amount:0,voucher_paid_amount:0});
});
