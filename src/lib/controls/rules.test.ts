// Every name, card ending, amount and reference here is made up.
import { describe, expect, it } from "vitest";
import type { Bill, Conversion, Payment, Redemption } from "./mail";
import { LINE, billedHigher, billFindings, doubleCharges, missingRefunds, pointsFindings, shortlist, tinyRepeats, untrackedCards, type ControlTxn, type Finding } from "./rules";

const name = (c: string) => `Card ••${c}`;
let n = 0;
const txn = (o: Partial<ControlTxn> = {}): ControlTxn => {
  const at = o.at ?? "2026-12-10T06:00:00Z";
  const amount = o.amount ?? 1500;
  return { id: `t${++n}`, card: "7301", at, day: at.slice(0, 10), type: "debit", amount, alertAmount: amount, billed: false, currency: "INR", originalAmount: o.originalAmount ?? amount, merchant: "Book Shop", orders: 0, ...o };
};
const rules = (f: Finding[]) => f.map((x) => x.rule);

describe("charged twice", () => {
  const first = () => txn(), again = (o = {}) => txn({ at: "2026-12-10T06:04:00Z", ...o });
  it("asks about the same shop and amount minutes apart", () => {
    const [f] = doubleCharges([first(), again()], name);
    expect(f).toMatchObject({ rule: "double_charge", rank: 1, amount: 1500 });
    expect(f.text).toContain("Book Shop charged Card ••7301 ₹1,500 twice within ten minutes on 10 Dec");
  });
  it("stays quiet when it was refunded, has two receipts, is another card, amount or shop, or came later", () => {
    expect(doubleCharges([first(), again(), txn({ type: "credit", at: "2026-12-12T06:00:00Z" })], name)).toEqual([]);
    expect(doubleCharges([txn({ orders: 1 }), again({ orders: 1 })], name)).toEqual([]);
    for (const o of [{ card: "7402" }, { amount: 1501 }, { merchant: "Tea Shop" }, { at: "2026-12-10T06:10:01Z" }]) expect(doubleCharges([first(), again(o)], name)).toEqual([]);
  });
  it("one refund excuses one repeat, not two", () => {
    const three = [first(), again(), txn({ at: "2026-12-10T06:06:00Z" }), txn({ type: "credit", at: "2026-12-12T06:00:00Z" })];
    expect(doubleCharges(three, name)).toHaveLength(1);
  });
  it("doesn't read two statement rows, which carry no time, as seconds apart", () => {
    const row = () => txn({ at: "2026-12-10T06:30:00+00:00" });
    expect(doubleCharges([row(), row()], name)).toEqual([]);
  });
  it("does ask about two alerts stamped the same second", () => {
    const row = () => txn({ at: "2026-12-10T14:37:12Z" });
    expect(doubleCharges([row(), row()], name)).toHaveLength(1);
  });
  it("another shop's refund excuses nothing, but one from an unnamed shop does", () => {
    const tea = txn({ merchant: "Tea Shop", at: "2026-12-09T06:00:00Z" });
    const credit = (merchant: string) => txn({ type: "credit", merchant, at: "2026-12-12T06:00:00Z" });
    expect(doubleCharges([tea, first(), again(), credit("Tea Shop")], name)).toHaveLength(1);
    expect(doubleCharges([tea, first(), again(), credit("TEA SHOP MUMBAI"), credit("The Book Shop Pvt Ltd")], name)).toEqual([]);
    expect(doubleCharges([tea, first(), again(), credit("An unnamed shop")], name)).toEqual([]);
  });
});

describe("tiny repeated charges", () => {
  const dollar = (day: string, o = {}) => txn({ at: `2026-11-${day}T06:00:00Z`, amount: 88, currency: "USD", originalAmount: 1, merchant: "Adverts", ...o });
  it("asks once about the whole run", () => {
    const f = tinyRepeats([dollar("01"), dollar("09"), dollar("20")], name);
    expect(f).toHaveLength(1);
    expect(f[0].text).toContain("Adverts took 3 tiny charges of USD 1 from Card ••7301 between 1 Nov and 20 Nov, none refunded");
  });
  it("stays quiet below three, when they were given back, and for small rupee purchases", () => {
    expect(tinyRepeats([dollar("01"), dollar("09")], name)).toEqual([]);
    expect(tinyRepeats([dollar("01"), dollar("09"), dollar("20"), dollar("21", { type: "credit" })], name)).toEqual([]);
    expect(tinyRepeats(["01", "02", "03"].map((d) => dollar(d, { currency: "INR", originalAmount: 88 })), name)).toEqual([]);
  });
});

describe("refunds that never came", () => {
  const promised = (o = {}) => ({ id: "r1", merchant: "Book Shop", amount: 900, on: "2026-12-01", creditId: null, card: null, ...o });
  it("waits ten days, then asks, and gives up after the window", () => {
    expect(missingRefunds([promised()], [], "2026-12-10", name)).toEqual([]);
    expect(missingRefunds([promised()], [], "2026-12-11", name)[0].text).toBe("Book Shop said on 1 Dec that ₹900 was being refunded. 10 days on, no card shows it.");
    expect(missingRefunds([promised()], [], "2027-03-01", name)).toEqual([]);
  });
  it("only accepts it on the card it was promised to, when the shop said which", () => {
    const arrived = txn({ type: "credit", amount: 900, card: "7402", at: "2026-12-04T06:00:00Z" });
    expect(missingRefunds([promised()], [arrived], "2026-12-20", name)).toEqual([]);
    expect(missingRefunds([promised({ card: "7301" })], [arrived], "2026-12-20", name)[0].text).toContain("refunded to Card ••7301. 19 days on, it isn't there");
  });
  it("counts one credit for one refund, and not one another refund already claimed", () => {
    const arrived = txn({ type: "credit", amount: 900, at: "2026-12-04T06:00:00Z" });
    expect(missingRefunds([promised({ card: "7301" }), promised({ id: "r2", card: "7301" })], [arrived], "2026-12-20", name)).toHaveLength(1);
    const found = missingRefunds([promised(), promised({ id: "r0", creditId: arrived.id })], [arrived], "2026-12-20", name);
    expect(found.map((f) => f.key)).toEqual(["refund:r1"]);
  });
  it("gives a credit to the refund that named its card first", () => {
    const arrived = txn({ type: "credit", amount: 900, at: "2026-12-04T06:00:00Z" });
    expect(missingRefunds([promised(), promised({ id: "r2", card: "7301" })], [arrived], "2026-12-20", name).map((f) => f.key)).toEqual(["refund:r1"]);
  });
  it("doesn't accept an old credit of the same size", () => {
    expect(missingRefunds([promised()], [txn({ type: "credit", amount: 900, at: "2026-11-20T06:00:00Z" })], "2026-12-20", name)).toHaveLength(1);
  });
});

it("asks about a bill clearly above its alert, not a small drift or a lower one", () => {
  const t = (alertAmount: number, amount: number, billed = true) => txn({ alertAmount, amount, billed });
  expect(billedHigher([t(3000, 3400)], name)[0].text).toContain("₹400 more than the alert said");
  expect(billedHigher([t(3000, 3400, false), t(3000, 3199), t(50000, 50900), t(3000, 2500), t(0, 900)], name)).toEqual([]);
});

describe("bills", () => {
  const bill = (o: Partial<Bill> = {}): Bill => ({ kind: "bill", id: "b", bank: "Axis", last4: "7301", total: 100000, dueOn: "2027-01-07", billedOn: "2026-12-17", ...o });
  const pay = (amount: number, on: string, last4 = "7301"): Payment => ({ kind: "payment", id: `p${++n}`, source: "protect@cred.club", last4, amount, on });
  const run = (bills: Bill[], payments: Payment[], today = "2027-01-02") => billFindings(bills, payments, today, (l) => (l === "7399" ? "7301" : l), name);

  it("adds up part payments and says what is left", () => {
    const [f] = run([bill()], [pay(40000, "2026-12-19"), pay(20000, "2026-12-28")]);
    expect(f).toMatchObject({ rule: "bill_due", rank: 1, amount: 40000 });
    expect(f.text).toBe("Card ••7301 is due on 7 Jan: emails show ₹60,000 of its ₹1,00,000 paid, so ₹40,000 is left.");
  });
  it("is quiet once paid, more than a week ahead, or when the bank owes KP", () => {
    expect(run([bill()], [pay(100000, "2026-12-30")])).toEqual([]);
    expect(run([bill()], [pay(99999.4, "2026-12-30")])).toEqual([]); // CRED drops paise
    expect(run([bill()], [], "2026-12-30")).toEqual([]);
    expect(run([bill({ total: -208 })], [])).toEqual([]);
  });
  it("doesn't let a payment already inside the bill, or to another card, clear it", () => {
    expect(run([bill()], [pay(120000, "2026-12-17")])[0].text).toContain("no payment email has arrived");
    expect(run([bill()], [pay(100000, "2026-12-20", "7402")])).toHaveLength(1);
  });
  it("follows a card that was replaced under a new number", () => expect(run([bill({ last4: "7399" })], [pay(100000, "2026-12-20")])).toEqual([]));
  it("says today and tomorrow, then that it was missed", () => {
    expect(run([bill()], [], "2027-01-07")[0].text).toContain("is due today");
    expect(run([bill()], [], "2027-01-06")[0].text).toContain("is due tomorrow");
    expect(run([bill()], [], "2027-01-08")[0]).toMatchObject({ rule: "bill_missed", rank: 1 });
  });
  it("puts late ones in a single line", () => {
    const late = run([bill(), bill({ last4: "7402", dueOn: "2027-01-05", total: 500 })], [pay(100000, "2027-01-08"), pay(500, "2027-01-06", "7402")], "2027-01-10");
    expect(rules(late)).toEqual(["bill_late"]);
    expect(late[0].text).toBe("2 bills were finished late: Card ••7402 ₹500 on 6 Jan, 1 day late; Card ••7301 ₹1,00,000 on 8 Jan, 1 day late. Banks can charge interest for this. Automatic full payment would stop it.");
  });
  it("counts one bill once when CRED and the bank both send it", () => {
    expect(run([bill({ billedOn: null }), bill()], [])).toHaveLength(1);
  });
  it("believes the revised bill, whichever email was read first", () => {
    const two = [bill({ total: 500, billedOn: "2026-12-16" }), bill({ total: 90000 })], same = [bill({ total: 500 }), bill({ total: 90000 })];
    for (const list of [two, [...two].reverse(), same, [...same].reverse()]) expect(run(list, [pay(500, "2026-12-20")])[0]).toMatchObject({ rule: "bill_due", amount: 89500 });
  });
  const nov = (o: Partial<Bill> = {}) => bill({ dueOn: "2026-12-07", billedOn: "2026-11-17", ...o });
  it("this month's payment never makes last month's bill look late or paid", () => {
    const f = run([nov(), bill()], [pay(100000, "2027-01-02")]);
    expect(rules(f)).toEqual(["bill_missed"]);
    expect(f[0].text).toContain("Its next bill, ₹1,00,000, may include it");
  });
  it("one payment never clears two bills", () => {
    expect(run([nov(), bill()], [pay(100000, "2026-12-05")]).map((x) => x.key)).toEqual(["bill:7301:2027-01-07"]);
  });
  it("takes a smaller next bill as proof the last one was paid", () => expect(rules(run([nov(), bill({ total: 400 })], []))).toEqual(["bill_due"]));
  it("accepts a payment made the day the bill came, if it is exactly the bill", () => {
    expect(run([bill()], [pay(100000, "2026-12-17")])).toEqual([]);
    expect(run([bill()], [pay(99000, "2026-12-17")])).toHaveLength(1);
  });
  it("works out the bill's day for HSBC's reminder, which doesn't print it", () => {
    const reminder = bill({ billedOn: null }); // due 7 January, so made 19 December
    expect(run([reminder], [pay(100000, "2026-12-20")])).toEqual([]);
    expect(run([reminder], [pay(90000, "2026-12-19"), pay(10000, "2026-12-18")])).toHaveLength(1);
  });
});

it("asks about a card that gets bills but isn't tracked, once", () => {
  const b = (dueOn: string, total: number): Bill => ({ kind: "bill", id: dueOn, bank: "HDFC", last4: "7999", total, dueOn, billedOn: null });
  const f = untrackedCards([b("2026-12-12", 10), b("2027-01-12", 20)], () => false);
  expect(f).toHaveLength(1);
  expect(f[0].text).toContain("latest ₹20, due 12 Jan");
  expect(untrackedCards([b("2026-12-12", 10)], () => true)).toEqual([]);
});

describe("points", () => {
  const now = new Date("2027-01-02T06:00:00Z");
  const redeem = (ref: string, at: string, points: number, left: number): Redemption => ({ kind: "redemption", id: ref, ref, account: "1122", points, left, at });
  const convert = (ref: string, done: boolean, at = "2026-12-20T06:00:00Z"): Conversion => ({ kind: "conversion", id: `${ref}${done}`, ref, program: "Hotel Points", status: done ? "done" : "started", at });
  it("asks where points went when no transfer email followed, in one question", () => {
    const f = pointsFindings([redeem("TECP1", "2026-12-20T06:00:00Z", 10000, 50000), redeem("TECP2", "2026-12-21T06:00:00Z", 5000, 45000)], [], [], now, name);
    expect(rules(f)).toEqual(["points_unexplained"]);
    expect(f[0].text).toBe("2 times, Axis points left Travel EDGE with no transfer email: 10,000 on 20 Dec, 5,000 on 21 Dec. That's 15,000 in all. Did you do all of them? If you didn't, call Axis.");
  });
  it("is quiet for a transfer that went through, one from this morning, and a small booking fee", () => {
    expect(pointsFindings([redeem("TECP1", "2026-12-20T06:00:00Z", 10000, 50000)], [convert("TECP1", false), convert("TECP1", true)], [], now, name)).toEqual([]);
    expect(pointsFindings([redeem("TECP1", "2027-01-02T01:00:00Z", 10000, 50000)], [], [], now, name)).toEqual([]);
    expect(pointsFindings([redeem("TE99", "2026-12-20T06:00:00Z", 300, 50000)], [], [], now, name)).toEqual([]);
  });
  it("speaks up when a transfer starts and never finishes", () => {
    const f = pointsFindings([redeem("TECP1", "2026-12-20T06:00:00Z", 10000, 50000)], [convert("TECP1", false)], [], now, name);
    expect(f[0]).toMatchObject({ rule: "points_stuck", amount: 10000 });
  });
  it("speaks up the same day when a transfer failed, unless a retry worked", () => {
    const spent = redeem("TECP1", "2027-01-02T01:00:00Z", 10000, 50000);
    const failed: Conversion = { ...convert("TECP1", false, "2027-01-02T02:00:00Z"), status: "failed" };
    expect(pointsFindings([spent], [convert("TECP1", false, "2027-01-02T01:00:00Z"), failed], [], now, name)[0].text).toContain("10,000 Axis points to Hotel Points failed on 2 Jan");
    expect(pointsFindings([spent], [failed, convert("TECP1", true)], [], now, name)).toEqual([]);
  });
  it("notices points that vanish between two redemption emails, but not ones earned", () => {
    const pair = (left: number) => [redeem("TE1", "2026-12-10T06:00:00Z", 300, 50000), redeem("TE2", "2026-12-20T06:00:00Z", 300, left)];
    expect(pointsFindings(pair(44700), [], [], now, name)[0].text).toContain("5,000 Axis points disappeared between 10 Dec and 20 Dec");
    expect(pointsFindings(pair(60000), [], [], now, name)).toEqual([]);
  });
  const read = (card: string, balance: number, on: string, bank = "axis") => ({ card, balance, on, bank });
  it("lets one redemption explain one card's fall, and never another bank's", () => {
    const spent = redeem("TECP1", "2026-12-20T06:00:00Z", 50000, 30000), done = convert("TECP1", true);
    const fall = (card: string, bank?: string) => [read(card, 80000, "2026-12-15", bank), read(card, 30000, "2026-12-29", bank)];
    expect(pointsFindings([spent], [done], [...fall("7301"), ...fall("7402")], now, name)).toHaveLength(1);
    expect(pointsFindings([spent], [done], fall("7503", "hsbc"), now, name)).toHaveLength(1);
  });
  it("doesn't forget a fall when the next balance arrives", () => {
    const f = pointsFindings([], [], [read("7301", 80000, "2026-12-15"), read("7301", 30000, "2026-12-29"), read("7301", 30100, "2027-01-01")], now, name);
    expect(f.map((x) => x.key)).toEqual(["points-drop:7301:2026-12-29"]);
  });
  it("uses the day's last balance, and each redemption once", () => {
    const day = [read("7301", 100000, "2026-12-15"), read("7301", 60000, "2026-12-28"), read("7301", 20000, "2026-12-29"), read("7301", 5000, "2026-12-29")];
    const spent = [redeem("TECP1", "2026-12-28T06:00:00Z", 40000, 60000), redeem("TECP2", "2026-12-28T18:00:00Z", 40000, 20000), redeem("TECP3", "2026-12-29T06:00:00Z", 15000, 5000)];
    const done = spent.map((r) => convert(r.ref, true));
    expect(pointsFindings(spent, done, day, now, name)).toEqual([]);
    expect(pointsFindings(spent.slice(0, 2), done, day, now, name)[0].text).toContain("15,000 are unexplained");
  });
  it("compares saved balances, less what redemptions explain", () => {
    const readings = [read("7301", 80000, "2026-12-15"), read("7301", 30000, "2026-12-29")];
    const transfer = redeem("TECP1", "2026-12-20T06:00:00Z", 50000, 30000);
    expect(pointsFindings([transfer], [convert("TECP1", true)], readings, now, name)).toEqual([]);
    expect(pointsFindings([], [], readings, now, name)[0].text).toContain("That's 50,000 unexplained");
  });
});

it("puts the urgent and the big first, and never drops the rest silently", () => {
  const f = (key: string, rank: 1 | 2 | 3, amount: number): Finding => ({ key, rule: "x", rank, amount, text: key });
  const items = shortlist([f("small", 2, 1), f("big", 1, 900), f("mid", 2, 5), f("bigger", 1, 1000), f("big", 1, 900)], 3);
  expect(items.map((i) => i.text).slice(0, 3)).toEqual(["bigger", "big", "mid"]);
  expect(items[3].text).toContain("1 more item after these");
  expect(shortlist([])).toEqual([]);
  // Small things share a line, each still named, and never push out or hide behind the rest.
  const mixed = shortlist([f("tip", 3, 9000), f("bill", 1, 10), f("fare", 3, 2), f("fee", 2, 1)], 1);
  expect(mixed.map((i) => i.text)).toEqual(["bill", "2 small things, fine unless one looks wrong to you: tip; fare.", "1 more item after these. Ask Claude for “the full controls list”."]);
  expect(shortlist([f("tip", 3, 1)])).toEqual([{ key: "tip", text: "tip" }]);
  expect(shortlist([{ ...f("tip", 3, 1), short: "a tip" }, f("fare", 3, 2)])[0].text).toContain(": fare; a tip.");
});

it("never writes a line KP's list would cut, and says how many it left out", () => {
  const long = "HSBC Premier - Somebody ••";
  const nameIt = (c: string) => `${long}${c}`;
  const late = billFindings(Array.from({ length: 6 }, (_, i): Bill => ({ kind: "bill", id: `b${i}`, bank: "HSBC", last4: `730${i}`, total: 123456.78, dueOn: "2026-12-26", billedOn: "2026-12-07" })),
    Array.from({ length: 6 }, (_, i): Payment => ({ kind: "payment", id: `p${i}`, source: "x", last4: `730${i}`, amount: 123456.78, on: "2026-12-29" })), "2027-01-02", (c) => c, nameIt);
  const moved = pointsFindings(Array.from({ length: 12 }, (_, i): Redemption => ({ kind: "redemption", id: `r${i}`, ref: `TECP${i}`, account: "1122", points: 100000, left: 9000000 - i * 100000, at: `2026-12-${10 + i}T06:00:00Z` })), [], [], new Date("2027-01-02T06:00:00Z"), nameIt);
  const small = Array.from({ length: 9 }, (_, i): Finding => ({ key: `s${i}`, rule: "x", rank: 3, amount: i, text: "x".repeat(200), short: `A Long Shop Name ₹1,23,456.78 twice on ${i} Dec` }));
  const lines = shortlist([...late, ...moved, ...small]);
  expect(lines).toHaveLength(3);
  for (const l of lines) expect(l.text.length, l.text).toBeLessThanOrEqual(LINE);
  for (const l of lines) expect(l.text).toMatch(/and \d+ more/);
  expect(shortlist([{ key: "k", rule: "x", rank: 1, amount: 1, text: "y".repeat(400) }])[0].text).toMatch(/^y+… \(ask Claude for the rest\)$/);
});
