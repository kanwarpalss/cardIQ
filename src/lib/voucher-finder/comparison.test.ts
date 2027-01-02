import { describe, expect, it } from "vitest";
import { emptyCatalogue, READERS, voucherListing, type Storefront, type VoucherDetails, type VoucherListing, type VoucherOffer } from "./catalog";
import { brandOf, compareVouchers, shortValidity, voucherFacts } from "./comparison";

const now = Date.parse("2027-01-02T12:00:00+05:30"), checkedAt = "2027-01-02T04:00:00.000Z";
const listing = (store: Storefront, name: string, details?: VoucherDetails, evidence: VoucherListing["evidence"] = "catalogue"): VoucherListing => ({
  ...voucherListing(store, name.toLowerCase().replace(/[^a-z\d]+/g, "-"), name, evidence),
  ...(details ? { details: { checkedAt, reader: READERS[store], ...details } } : {}) });
const offer = (label: string, terms?: string, more: Partial<VoucherOffer> = {}): VoucherOffer => ({ kind: "upfront", label, terms, ...more });
const money = (one: VoucherOffer, store: Storefront = "woohoo", details: VoucherDetails = {}) => {
  const { money: { value, how } } = voucherFacts(listing(store, "Sample", { ...details, offers: [one] }), now);
  return [value, how];
};
const search = (rows: VoucherListing[], query = "sample", sort: Parameters<typeof compareVouchers>[3] = "rewards", store?: Storefront) => {
  const catalogue = emptyCatalogue();
  for (const row of rows) (catalogue.stores[row.store] ??= { rows: [], checkedAt }).rows.push(row);
  return compareVouchers(catalogue, query, store, sort, now);
};

describe("one set of short fields for every shop", () => {
  it("says the same things in the same words whichever shop it is", () => {
    const facts = (row: VoucherListing) => { const f = voucherFacts(row, now); return [f.rewards.value, f.money.value, f.works, f.amounts, f.valid]; };
    expect(facts(listing("ishop", "Sample", { amounts: [{ value: 2000, rate: { points: 6, iCash: 2.25 } }, { value: 500, rate: { points: 6, iCash: 2.25 } }], redemption: "Online and in store", validity: "365 days" })))
      .toEqual(["6X", "2.25% iCash", "Online + store", "₹500–₹2,000", "12\u00a0months"]);
    expect(facts(listing("smartbuy", "Sample", { accelerated: true, acceleratedAmounts: [10000], amounts: [{ value: 10000, stock: "available" }], offers: [offer("Flat 5% OFF", undefined, { checkout: "instadeal" })], redemption: "Online", validity: "Upto 6 Months" })))
      .toEqual(["5X", "5% off", "Online", "₹10,000 only", "Up to 6\u00a0months"]);
    expect(facts(listing("gyftr", "Sample", { range: { min: 50, max: 100000 }, offers: [], redemption: "In store" }))).toEqual(["None", "None", "In store", "₹50–₹1,00,000", "Not stated"]);
  });

  it("keeps 'none', 'not stated' and 'not checked' apart", () => {
    for (const store of ["woohoo", "smartbuy"] as const) {
      const facts = voucherFacts(listing(store, "Sample"), now);
      expect([facts.money.value, facts.works, facts.amounts, facts.valid, facts.checkedAt]).toEqual(["Not checked", "Not checked", "Not checked", "Not checked", undefined]);
    }
    expect(voucherFacts(listing("smartbuy", "Sample"), now).rewards.value).toBe("Not checked");
    expect(voucherFacts(listing("smartbuy", "Sample", { accelerated: false, offers: [] }), now)).toMatchObject({ rewards: { value: "None" }, money: { value: "None" }, works: "Not stated" });
    // Read before the reader knew where a card works: that is unchecked, not unstated.
    expect(voucherFacts(listing("woohoo", "Sample", { reader: undefined, validity: "1 year" }), now)).toMatchObject({ works: "Not checked", valid: "12\u00a0months" });
  });

  it("only calls a voucher sold out when every amount is, and leaves a sold-out amount out of the range", () => {
    const amounts = [{ value: 500, stock: "sold out" as const }, { value: 1000, stock: "available" as const }, { value: 2000, stock: "available" as const }];
    expect(voucherFacts(listing("smartbuy", "Sample", { amounts }), now)).toMatchObject({ amounts: "₹1,000–₹2,000", soldOut: false, tags: [], notes: [{ label: "Sold out", text: "₹500" }] });
    expect(voucherFacts(listing("smartbuy", "Sample", { amounts: amounts.slice(0, 1) }), now)).toMatchObject({ amounts: "Sold out", soldOut: true, tags: ["Sold out"] });
    // The same amount can be listed twice, once from each checkout.
    expect(voucherFacts(listing("smartbuy", "Sample", { amounts: [...amounts, { value: 500, stock: "available" }] }), now)).toMatchObject({ amounts: "₹500–₹2,000", soldOut: false });
  });

  it("puts a processing fee beside the shop's name, and its wording in the details", () => {
    const facts = voucherFacts(listing("ishop", "Sample", { fee: "2.5% on credit or debit card payments", monthlyLimit: 10000 }), now);
    expect(facts.tags).toEqual(["2.5% fee"]);
    expect(facts.notes).toEqual([{ label: "Fee", text: "2.5% on credit or debit card payments" }, { label: "Monthly limit", text: "₹10,000 in ICICI’s FAQ" }]);
    expect(voucherFacts(listing("ishop", "Sample", { monthlyLimit: 2000, amounts: [{ value: 5000, rate: { points: 6 } }] }), now).notes).toEqual([{ label: "Monthly limit", text: "₹2,000 in ICICI’s FAQ, though iShop sells bigger ones" }]);
  });

  it("adds the small discount that comes with 5X to Accelerated Rewards, never to Money Off", () => {
    const facts = voucherFacts(listing("smartbuy", "Sample", { accelerated: true, acceleratedAmounts: [500], amounts: [{ value: 500, stock: "available" }],
      offers: [offer("Flat 2% OFF on Sample Gift Vouchers", undefined, { checkout: "accelerated" }), offer("Flat 4% OFF", undefined, { checkout: "instadeal" })] }), now);
    expect(facts.rewards).toMatchObject({ value: "5X", how: "Infinia · plus 2% off" });
    expect(facts.money).toMatchObject({ value: "4% off", how: "Insta Deals" });
    expect(facts.others).toEqual([]);
  });
});

describe("Money Off in a few words", () => {
  it.each([
    ["4% off", "Use coupon code SAMPLE to get instant discount on your order when you pay using UPI.", "UPI · code SAMPLE"],
    ["3% off", "Use coupon code SAMPLECC to get instant discount .on your order when you pay using Credit Card or Net Banking.", "Credit card or Net Banking · code SAMPLECC"],
    ["5% off", "Use coupon code SAMPLE to get instant discount on EMI payments. Valid on all eligible Credit Card EMI and Debit Card EMI transactions.", "EMI only · code SAMPLE"],
    ["10% off", "Use code SAMPLE10 to get 10% instant discount on the order value of up to Rs.1,000. Once per customer. Valid on payment via UPI. Applicable on web and app. Only for new users.", "UPI · code SAMPLE10 · new customers only · once per customer · orders up to ₹1,000"],
    ["10% off", "Use coupon code SAMPLE to get 10% instant discount on orders of Rs.5,000 and above when you pay using UPI.", "UPI · code SAMPLE · orders from ₹5,000"],
    ["5% off", "Use code SAMPLE to get flat 5% Off on order value of Rs.500. Valid on UPI payment. Valid only on web. Maximum discount ₹25.", "UPI · code SAMPLE · on a ₹500 order · up to ₹25 · website only"],
    ["2% off", "Auto-Applied", "Applied by itself"],
    ["6% off", "Use coupon code SAMPLE6. Valid on order value of Rs.5,000 and above.", "Code SAMPLE6 · orders from ₹5,000"],
    ["6% off", "Use coupon code SAMPLE6. Valid on order value of Rs.5001 and above.", "Code SAMPLE6 · orders from ₹5,001"],
    ["3% off", "Use coupon code SAMPLEEMI. Valid on Credit Card EMI. EMI can be availed only on orders with a final payable value of ₹5,000 or more after all discounts.", "EMI only · code SAMPLEEMI · orders from ₹5,000"],
    ["4% off", "Pay using UPI. Not valid on EMI or Credit Card transactions.", "UPI"],
    ["10% off", "Valid for first-time users only, once per user. Minimum order value of Rs.2000.", "New customers only · once per customer · orders from ₹2,000"],
    ["4% off", "Pay using Debit Card. Cannot be used with UPI.", "Debit card"],
  ])("%s: %s", (label, terms, how) => expect(money(offer(label, terms))).toEqual([label, how]));

  it("says when the saving comes back later and as what", () => {
    expect(money(offer("6% cashback", "Use coupon code BACK to get cashback on your order when you pay via UPI. Cashback will be credited to your Woohoo account in the form of Woohoo Points, which can be used to purchase any gift card.", { kind: "cashback" })))
      .toEqual(["6% cashback", "UPI · code BACK · paid as Woohoo points"]);
    expect(money(offer("Get 6% worth FREE Sample Gift Card", "Use coupon code BOGO6 to get FREE 6% worth Sample Gift Card.", { kind: "promotion" }))).toEqual(["6% free gift card", "Code BOGO6"]);
  });

  it("finds the percentage in the terms when the title leaves it out, and never invents one", () => {
    expect(money(offer("Discount on UPI Payments", "Get 4% instant discount on your order when you pay using UPI.", { kind: "promotion" }))).toEqual(["4% off", "UPI"]);
    for (const label of ["3X Reward Points", "Extra 3% points", "Flat Rs.100 off"]) {
      const row = listing("woohoo", "Sample", { offers: [offer(label, "18% GST applies on card fees.", { kind: "promotion" })] }), facts = voucherFacts(row, now);
      // Shown in full in the details, but never as a saving to pick or the best one.
      expect([facts.money, facts.others]).toMatchObject([{ value: "See offer", rank: 0 }, [{ value: label, rank: 0 }]]);
      const [group] = search([row, listing("gyftr", "Sample", { offers: [] })]);
      expect(group.bestMoney).toBe(0);
      expect(group.shops.find(shop => shop.facts.row.store === "woohoo")?.more.map(line => line.value)).toEqual([label]);
    }
  });

  it("ties a rate iShop's list shows to its one amount until the page is read", () => {
    const listed = { amount: 500, rate: { points: 6, iCash: 1 } }, facts = voucherFacts(listing("ishop", "Sample", { stale: true, amounts: [{ value: 500 }, { value: 5000 }], listed }), now);
    expect([facts.rewards.how, facts.money.how, facts.amounts]).toEqual(["Emeralde · on ₹500", "Net Banking · on ₹500", "₹500–₹5,000"]);
    expect(facts.notes).toContainEqual({ label: "Other amounts", text: "Rates not checked yet" });
    expect(voucherFacts(listing("ishop", "Sample", { amounts: [{ value: 500, rate: { points: 6 } }], listed }), now).rewards.how).toBe("Emeralde");
  });

  it("reads the Insta Deals line saved before offers were read one by one", () => {
    const facts = voucherFacts(listing("smartbuy", "Sample", { offer: "Insta Deals: Flat 7% OFF. Eligible amounts and payment methods can vary." }), now);
    expect(facts.money).toMatchObject({ value: "7% off", how: "Insta Deals" });
    expect(voucherFacts(listing("woohoo", "Sample", { offer: "Advertised: Perfect for gifting" }), now).money.value).toBe("None");
  });

  it("shortens a long list of ways to pay and keeps the whole list in the details", () => {
    const row = listing("gyftr", "Sample", { offers: [offer("10% off", undefined, { pay: ["UPI", "Credit Card", "Net Banking", "Debit Card", "e-Pay"] }), offer("9% off", undefined, { pay: ["MobiKwik"] })] });
    const facts = voucherFacts(row, now);
    expect(facts.money.how).toBe("Any card, UPI + 2 more");
    expect(facts.notes).toEqual([{ label: "10% off", text: "Any card, UPI, Net Banking or e-Pay" }]);
    expect(facts.others).toMatchObject([{ value: "9% off", how: "MobiKwik" }]);
  });

  it("leads with a discount anyone can have over a bigger one with a catch, and drops expired ones", () => {
    const facts = voucherFacts(listing("woohoo", "Sample", { offers: [offer("10% off", "Only for new users."), offer("4% off", "Pay using UPI."), offer("6% cashback", "", { kind: "cashback" }), offer("20% off", "", { endsAt: "2027-01-01T00:00:00Z" })] }), now);
    expect([facts.money, ...facts.others].map(benefit => benefit.value)).toEqual(["4% off", "10% off", "6% cashback"]);
  });
});

describe("how long a voucher lasts", () => {
  it.each([["365 days", "12 months"], ["365 Days from the date of activation", "12 months"], ["1 Yr", "12 months"], ["1 years from the date of issue.", "12 months"], ["4 Years", "4 years"], ["1 year and 6 months", "18 months"], ["Valid for 30 days, extendable up to 3 months", "30 days"], ["6 Months or valid till 31-12-2027 whichever is earlier", "Up to 6 months"], ["364 days", "364 days"],
    ["Upto 12 Months", "Up to 12 months"], ["6 Month from the date of activation", "6 months"], ["1 month", "1 month"], ["valid till 17-08-2027 from the date of activation", "Until 17 Aug 2027"], ["No expiry", "No expiry"], [undefined, undefined]])(
    "%s → %s", (text, short) => expect(shortValidity(text)?.replace("\u00a0", " ")).toBe(short));
});

describe("one row per shop", () => {
  it.each(["Sample E-Gift Card", "Sample Gift Card - Rs.1000", "Sample E-Gift Card - BOGO", "Sample Gift Instant Voucher", "Sample E Gift Card", "Sample Egift Cards", "Sample Buy One Get One", "Sample Gift Card B2b", "Sample E-Gift Card (Instant Voucher)", "Sample B2c E Gift Instant Voucher", "Sample Omni", "Sample Edition E-Gift Card", "Sample Qc E Gift Card", "Sample"])(
    "%s is Sample", (name) => expect(brandOf(name)).toBe("Sample"));
  it("doesn't trim a brand down to nothing or cut into its own words", () => {
    expect(brandOf("Reliance Digital E-Gift Card")).toBe("Reliance Digital");
    expect(["Gift Voucher", "Luxe Gift Card Sample", "Sample Online E-Gift Card", "Lakme", "Sample Cardio"].map(brandOf)).toEqual(["Gift Voucher", "Luxe Gift Card Sample", "Sample Online", "Lakme", "Sample Cardio"]);
  });

  it("folds a shop's other offers and listings under one row, without repeating any", () => {
    const upi = offer("4% off", "Pay using UPI. Use coupon code SAVE"), card = offer("3% off", "Pay using Credit Card. Use coupon code SAVECC"), range = { min: 50, max: 10000 };
    const [group, ...others] = search([
      listing("woohoo", "Sample E-Gift Card - BOGO", { range: { min: 1000, max: 10000 }, offers: [offer("Get 6% worth FREE Sample Gift Card", "Use coupon code BOGO6", { kind: "promotion" })] }),
      listing("woohoo", "Sample E-Gift Card", { range, offers: [card, upi] }), listing("woohoo", "Sample Gift Instant Voucher", { range, offers: [upi, card] }),
      listing("woohoo", "Sample Gift Card - Rs.1000", { amounts: [{ value: 1000 }], plastic: true }), listing("woohoo", "Sample Egift Card", undefined, "index"),
      listing("gyftr", "Sample", { amounts: [{ value: 500 }], offers: [] }),
    ]);
    expect(others).toEqual([]);
    expect(group.shops.map(shop => shop.facts.row.store)).toEqual(["woohoo", "gyftr"]);
    expect(group.shops[0].facts).toMatchObject({ row: { name: "Sample E-Gift Card" }, money: { value: "4% off" }, amounts: "₹50–₹10,000" });
    expect(group.shops[0].more.map(({ value, how, amounts }) => [value, how, amounts])).toEqual([
      ["3% off", "Credit card · code SAVECC", "₹50–₹10,000"], ["6% free gift card", "Code BOGO6", "₹1,000–₹10,000"],
      ["Not checked", "Sample Egift Card", "Not checked"], ["No offer", "Plastic card", "₹1,000 only"]]);
  });

  it("repeats an offer from another listing only when it reaches amounts the first one doesn't", () => {
    const upi = offer("4% off", "Pay using UPI."), more = (max: number) => search([listing("woohoo", "Sample E-Gift Card", { range: { min: 100, max: 5000 }, offers: [upi] }),
      listing("woohoo", "Sample Gift Instant Voucher", { range: { min: 500, max }, offers: [upi] })])[0].shops[0].more.map(line => line.amounts);
    expect(more(5000)).toEqual([]);
    expect(more(10000)).toEqual(["₹500–₹10,000"]);
  });

  it("groups different vouchers of one brand apart, the searched one first", () => {
    const rows = [listing("gyftr", "Sample Fresh"), listing("smartbuy", "Big Sample"), listing("woohoo", "Sample Pay E-Gift Card"), listing("ishop", "Sample Pay", { amounts: [{ value: 500, rate: { points: 6 } }] })];
    expect(search(rows, "sample pay").map(group => [group.brand, group.shops.length])).toEqual([["Sample Pay", 2]]);
    expect(search(rows, "sample").map(group => group.brand)).toEqual(["Sample Fresh", "Sample Pay", "Big Sample"]);
    expect(search(rows, "sample", "rewards", "woohoo").map(group => group.brand)).toEqual(["Sample Pay"]);
    expect(search(rows, "nothing like it")).toEqual([]);
  });

  const choices = [
    listing("gyftr", "Sample", { amounts: [{ value: 500 }], offers: [offer("9% off")], checkedAt: "2027-01-01T00:00:00.000Z" }),
    listing("smartbuy", "Sample", { accelerated: true, amounts: [{ value: 500, stock: "available" }], offers: [offer("Flat 5% OFF", undefined, { checkout: "instadeal" })] }),
    listing("ishop", "Sample", { amounts: [{ value: 500, rate: { points: 6, iCash: 2 } }], checkedAt: "2026-12-01T00:00:00.000Z" }),
    listing("smartbuyWoohoo", "Sample"), listing("woohoo", "Sample"),
  ];
  it("sorts by the side of the choice picked and knows the best of each", () => {
    const stores = (sort: "rewards" | "money" | "recent") => search(choices, "sample", sort)[0].shops.map(shop => shop.facts.row.store);
    expect(stores("rewards")).toEqual(["ishop", "smartbuy", "smartbuyWoohoo", "gyftr", "woohoo"]);
    expect(search(choices, "sample", "rewards", "ishop")[0]).toMatchObject({ bestRewards: 0, bestMoney: 0 });
    expect(stores("money")).toEqual(["gyftr", "smartbuy", "ishop", "smartbuyWoohoo", "woohoo"]);
    expect(stores("recent").slice(0, 3)).toEqual(["smartbuy", "gyftr", "ishop"]);
    expect(search(choices)[0]).toMatchObject({ bestRewards: 6, bestMoney: 9 });
  });

  it("puts a voucher the shop has stopped selling last, even when others show no benefit", () => {
    const [group] = search([{ ...listing("ishop", "Sample", undefined, "purchase history"), unlisted: true }, listing("woohoo", "Sample", { offers: [] }), listing("gyftr", "Sample", { offers: [] })]);
    expect(group.shops.at(-1)?.facts).toMatchObject({ row: { store: "ishop" }, tags: ["Not on iShop now"] });
  });

  it("never puts a sold-out shop first or calls it the best", () => {
    const gone = listing("smartbuy", "Sample", { accelerated: true, amounts: [{ value: 500, stock: "sold out" }], offers: [offer("Flat 20% OFF")] });
    const [group] = search([gone, choices[0], listing("woohoo", "Sample", { offers: [] })]);
    expect(group.shops.at(-1)?.facts.soldOut).toBe(true);
    expect(group).toMatchObject({ bestRewards: 0, bestMoney: 9 });
  });
});
