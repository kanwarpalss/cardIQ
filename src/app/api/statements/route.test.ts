// The Statements screen from typed password to saved rows, with the real reading and
// matching code. Only Gmail, the PDF library and the database are stand-ins.
// Every name, password, card ending and amount is made up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const UID = "00000000-0000-4000-8000-000000000001";
const PASSWORD = "RAVI0507";
type Row = Record<string, unknown>;
type Mail = { id: string; from: string; subject: string; receivedAt: string; files: { name: string; password: string | null; rows: string[][]; damaged?: boolean }[] };
const world = vi.hoisted(() => ({
  user: null as { id: string } | null,
  connected: true,
  tables: {} as Record<string, Row[]>,
  failOn: null as string | null,
  mails: [] as Mail[],
  fetched: [] as string[],
  files: {} as Record<string, string>,
  uploadsToFail: 0,
  defaults: {} as Record<string, string>,
  log: [] as string[],
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: world.user } }) },
    from: (table: string) => {
      const rows = (world.tables[table] ??= []);
      const keep: ((r: Row) => boolean)[] = [];
      let change: Row | null = null, insert: Row[] | null = null, range: [number, number] = [0, 9999];
      const settle = () => {
        const verb = insert ? "insert" : change ? "update" : "select";
        if (world.failOn === `${verb} ${table}`) return { data: null, count: null, error: { message: "no connection" } };
        if (insert) {
          const fresh = insert.filter((n) => !rows.some((r) => r.gmail_message_id === n.gmail_message_id));
          fresh.forEach((n) => rows.push({ id: `new-${rows.length}`, ...n }));
          world.log.push(`insert ${fresh.length}`);
          return { data: fresh.map(() => ({ id: "x" })), error: null };
        }
        const hit = rows.filter((r) => keep.every((k) => k(r)));
        if (change) { hit.forEach((r) => Object.assign(r, change)); world.log.push("bill"); }
        return { data: hit.slice(range[0], range[1] + 1).map((r) => ({ ...r })), count: hit.length, error: null };
      };
      const q: Record<string, unknown> = {
        select: () => q, order: () => q, limit: () => q,
        eq: (c: string, v: unknown) => { if (c !== "user_id") keep.push((r) => r[c] === v); return q; },
        is: (c: string, v: unknown) => { keep.push((r) => (r[c] ?? null) === v); return q; },
        not: () => q,
        gte: (c: string, v: string) => { keep.push((r) => String(r[c]) >= v); return q; },
        like: (c: string, v: string) => { keep.push((r) => String(r[c]).startsWith(v.replace("%", ""))); return q; },
        range: (a: number, b: number) => { range = [a, b]; return q; },
        update: (v: Row) => { change = v; return q; },
        upsert: (v: Row[]) => { insert = v; return q; },
        maybeSingle: async () => ({ data: null, error: null }),
        then: (done: (v: unknown) => void) => done(settle()),
      };
      return q;
    },
  }),
}));
vi.mock("@/lib/rewards/runtime", () => ({ rewardsAdminClient: () => ({ storage: { from: () => ({
  download: async (path: string) => world.files[path] === undefined ? { data: null, error: { message: "Object not found" } } : { data: { text: async () => world.files[path] }, error: null },
  list: async (_uid: string, { search }: { search: string }) => ({ data: Object.keys(world.files).filter((f) => f.endsWith(search)).map(() => ({ name: search })), error: null }),
  upload: async (path: string, body: string) => {
    if (world.uploadsToFail-- > 0) return { error: { message: "storage is down" } };
    world.files[path] = body;
    world.log.push("record");
    return { error: null };
  },
}) } }) }));
vi.mock("@/lib/gmail/mailbox", async (original) => ({
  ...await original<typeof import("@/lib/gmail/mailbox")>(),
  mailboxOf: async () => world.connected ? { user: `u${Math.random()}`, pass: "p", open: () => ({
    searchHeaders: async () => world.mails.map((m) => ({ ...m, date: m.receivedAt, files: m.files.map((f) => f.name) })),
    fetchMessage: async (id: string) => {
      world.fetched.push(id);
      return { attachments: world.mails.find((m) => m.id === id)!.files.map((f) => ({ filename: f.name, getBytes: async () => new TextEncoder().encode(JSON.stringify(f)) })) };
    },
    close: async () => {},
  }) } : null,
}));
vi.mock("@/lib/gmail/mail-source", () => ({ ImapSource: class {
  searchHeaders = async () => { if (world.failOn === "gmail") throw new Error("login refused"); return world.mails.map((m) => ({ ...m, date: m.receivedAt, files: m.files.map((f) => f.name) })); };
  close = async () => {};
} }));
vi.mock("@/lib/statements/pdf-rows", () => ({
  openPdf: async (bytes: Uint8Array, password: string) => {
    const file = JSON.parse(new TextDecoder().decode(bytes)) as Mail["files"][number];
    if (file.damaged) throw new Error("bad XRef");
    return file.password === null || file.password === password ? { file, destroy: async () => {} } : null;
  },
  extractLines: async ({ file }: { file: Mail["files"][number] }) => [file.rows.map((cells, i) => ({ y: 800 - i * 10, cells: cells.map((s, k) => ({ x: 40 + k * 60, s })) }))],
}));
vi.mock("@/lib/private-details", async (original) => ({ ...await original<typeof import("@/lib/private-details")>(), privateDetails: () => ({ statementDefaults: world.defaults }), reissuedCards: () => [["7001", "7301"]] }));

import { GET, POST } from "./route";

const check = async (bank: unknown = "axis", password: unknown = PASSWORD) => {
  const res = await POST(new Request("http://localhost/api/statements", { method: "POST", body: JSON.stringify({ bank, password }) }));
  return { status: res.status, body: await res.json() as Record<string, unknown> };
};
const get = async (part = "") => {
  const res = await GET(new Request(`http://localhost/api/statements${part}`));
  return { status: res.status, body: await res.json() as Record<string, unknown> };
};
const added = () => world.tables.transactions.filter((r) => String(r.gmail_message_id).startsWith("stmt:"));
const record = () => (world.files[`${UID}/statement-checks.json`] ? JSON.parse(world.files[`${UID}/statement-checks.json`]).checks : {}) as Record<string, { result: string; added: number; concerns: { kind: string; text: string }[] }>;

const head = (previous: string, due: string, card = "7301") => [["Previous Balance - Payments - Credits + Purchase + Cash Advance + Other Debit&Charges"], [`${previous} Dr`, `${due} Dr`], ["Card No:", `5241 29XX XXXX ${card}`]];
// 100 before, 1,000 + 500 + 43 + 750 + 118 charged, 250 refunded and 100 paid: 2,161 due.
const december = [...head("100.00", "2,161.00"),
  ["01/12/2026", "BOOK SHOP,MUMBAI", "MISC", "1,000.00 Dr"],
  ["02/12/2026", "NIGHT DINER,PUNE", "DINING", "500.00 Dr"],
  ["03/12/2026", "TRAM TICKETS,ZURICH", "( CHF 0.43 )", "TRAVEL", "43.00 Dr"],
  ["04/12/2026", "TOY SHOP,MUMBAI", "MISC", "750.00 Dr"],
  ["05/12/2026", "TOY SHOP,MUMBAI", "MISC", "250.00 Cr"],
  ["06/12/2026", "LATE PAYMENT FEE", "118.00 Dr"],
  ["07/12/2026", "BBPS PAYMENT RECEIVED", "100.00 Cr"]];
const mail = (o: Partial<Mail> & { id: string }, file: Partial<Mail["files"][number]> = {}): Mail => ({
  from: "cc.statements@axis.bank.in", subject: "Your Axis Bank Magnus Burgundy Credit Card Statement ending XX01 - December 2026", receivedAt: "2026-12-19T06:00:00Z",
  files: [{ name: "Credit Card Statement.pdf", password: PASSWORD, rows: december, ...file }], ...o,
});
const alert = (id: string, o: Row): Row => ({ id, card_last4: "7301", txn_type: "debit", original_currency: "INR", original_amount: o.amount_inr, merchant: null, category: null, subcategory: null, gmail_message_id: `mail-${id}`, statement_amount_inr: null, statement_txn_on: null, ...o });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-02T06:00:00Z") });
  Object.assign(world, {
    user: { id: UID }, connected: true, failOn: null, mails: [mail({ id: "dec" })], fetched: [], files: {}, uploadsToFail: 0, defaults: {}, log: [],
    tables: {
      cards: [{ id: "card-1", last4: "7301", product_key: "axis_magnus_burgundy", nickname: null }],
      transactions: [
        alert("book", { amount_inr: 1000, txn_at: "2026-12-01T08:00:00Z", merchant: "Book Shop" }),
        alert("tram", { amount_inr: 41, txn_at: "2026-12-03T08:00:00Z", merchant: "Tram Tickets", original_currency: "CHF", original_amount: 0.43 }),
        alert("toy", { amount_inr: 750, txn_at: "2026-12-04T08:00:00Z", merchant: "Toy Shop" }),
      ],
      gmail_seen_messages: [], merchant_mappings: [], user_category_taxonomy: [],
    },
  });
  vi.spyOn(console, "error").mockImplementation((...args) => { world.log.push(`said ${args.join(" ")}`); });
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe("checking a bank's statements", () => {
  it("adds what no alert mentioned, notes what was really billed, and records the statement", async () => {
    expect(await check()).toEqual({ status: 200, body: { opened: 1, unread: 0, locked: 0, damaged: 0, left: 0, added: 3, billed: 3 } });
    expect(added().map((r) => [r.merchant, r.txn_type, r.amount_inr, r.card_id])).toEqual([
      ["Night Diner", "debit", 500, "card-1"], ["Toy Shop", "credit", 250, "card-1"], ["Axis Bank Fees", "debit", 118, "card-1"]]);
    expect(world.tables.transactions.find((r) => r.id === "tram")).toMatchObject({ amount_inr: 41, statement_amount_inr: 43, statement_txn_on: "2026-12-03" });
    expect(record().dec).toMatchObject({ result: "balanced", added: 3 });
    expect(record().dec.concerns.map((c) => c.kind).sort()).toEqual(["late_fee", "no_alert"]);
  });
  it("leaves no trace of the password anywhere, even when things go wrong", async () => {
    const first = await check();
    const wrong = await check("axis", "secret-guess");
    world.failOn = "select transactions";
    const broken = await check();
    const everywhere = JSON.stringify([world.tables, world.files, world.log, first, wrong, broken]).toLowerCase();
    expect(everywhere).not.toContain(PASSWORD.toLowerCase());
    expect(everywhere).not.toContain("secret-guess");
  });
  it("a second press finds nothing waiting and adds nothing", async () => {
    await check();
    const before = JSON.stringify(world.tables);
    expect(await check()).toEqual({ status: 404, body: { error: "No Axis statement is waiting." } });
    expect(JSON.stringify(world.tables)).toBe(before);
  });
  it("forgives capitals, which a phone keyboard changes", async () => {
    expect((await check("axis", " ravi0507 ")).status).toBe(200);
  });
  it("opens only that bank's mail", async () => {
    world.mails.push(mail({ id: "au", from: "estatements@aubank.in", subject: "Your CheQ AU Visa Credit Card Statement -November 2026 is here!" }));
    await check();
    expect(world.fetched).toEqual(["dec"]);
  });
  it("takes six at a time and says how many are left", async () => {
    world.mails = Array.from({ length: 8 }, (_, i) => mail({ id: `m${i}` }, { rows: [] }));
    expect((await check()).body).toMatchObject({ opened: 6, left: 2 });
  });
});

describe("a password that doesn't fit", () => {
  const untouched = () => { expect(added()).toEqual([]); expect(record()).toEqual({}); };
  it("opens nothing, changes nothing and stays waiting", async () => {
    expect(await check("axis", "nope")).toEqual({ status: 422, body: { error: "That password didn’t open the Axis statement." } });
    untouched();
    expect((await check()).status).toBe(200);
  });
  it("isn't taken as right because an unlocked leaflet opened", async () => {
    world.mails[0].files.push({ name: "Summer offers.pdf", password: null, rows: [] }, { name: "Most Important Terms.pdf", password: null, rows: [] });
    expect((await check("axis", "nope")).status).toBe(422);
    untouched();
    expect((await check()).body).toMatchObject({ opened: 1, added: 3 });
  });
  it("keeps the cards it did open, and says how many stayed shut", async () => {
    world.mails.push(mail({ id: "other" }, { password: "RAVI9999" }));
    expect((await check()).body).toMatchObject({ opened: 1, locked: 1 });
    expect(Object.keys(record())).toEqual(["dec"]);
    expect((await get("?part=waiting")).body.banks).toMatchObject([{ family: "axis", count: 1 }]);
  });
  it.each([["", 400], ["   ", 400], ["x".repeat(101), 400], [null, 400], [12345678, 400]])("refuses %j before asking the mailbox", async (password, status) => {
    expect((await check("axis", password)).status).toBe(status);
    expect(world.fetched).toEqual([]);
  });
  it.each([[""], [null], ["../x"], ["AXIS"], [{}]])("refuses %j as a bank", async (bank) => { expect((await check(bank)).status).toBe(400); });
});

describe("a statement that can't be trusted", () => {
  it("that doesn't add up adds nothing, says so, and can be tried again", async () => {
    world.mails[0].files[0].rows = december.filter((r) => !r[1]?.startsWith("TOY SHOP"));
    expect((await check()).body).toMatchObject({ opened: 1, unread: 1, added: 0, billed: 0 });
    expect(record().dec).toMatchObject({ result: "didnt_balance", added: 0 });
    expect((await get("?part=waiting")).body.banks).toEqual([]);
    world.mails[0].files[0].rows = december;
    expect((await check()).body).toMatchObject({ opened: 1, added: 3 });
    expect(record().dec.result).toBe("balanced");
  });
  it("that is damaged doesn't stop the bank's other one", async () => {
    world.mails.unshift(mail({ id: "bad", receivedAt: "2026-11-19T06:00:00Z" }, { damaged: true }));
    expect((await check()).body).toMatchObject({ opened: 1, damaged: 1, added: 3 });
    expect(Object.keys(record())).toEqual(["dec"]);
  });
  it("that is the only one and damaged says so, rather than blaming the password", async () => {
    world.mails[0].files[0].damaged = true;
    expect((await check()).body.error).toContain("looks damaged");
  });
  it("with no card number printed goes to the bank's only card, or is flagged when there are two", async () => {
    const bare = [["Previous Balance"], ["100.00", "600.00"], ["05/12/2026", "CORNER CAFE", "500.00", "DR"]];
    Object.assign(world, { mails: [mail({ id: "ind", from: "creditcard.estatements@indusind.com", subject: "Your IndusInd Bank Credit Card statement for period 24-Nov-26 to 23-Dec-26" }, { rows: bare })] });
    world.tables.cards.push({ id: "card-2", last4: "7402", product_key: "indusind_legend", nickname: null }, { id: "card-3", last4: "7403", product_key: "indusind_other", nickname: null });
    await check("indusind");
    expect(added()).toEqual([]);
    expect(record().ind.concerns[0].text).toBe("The IndusInd statement of 19 Dec doesn't say which card one charge is on, so it wasn't compared.");
    world.tables.cards.pop();
    world.files = {};
    expect((await check("indusind")).body).toMatchObject({ added: 1 });
    expect(added()[0]).toMatchObject({ card_last4: "7402", card_id: "card-2", amount_inr: 500 });
  });
});

describe("charges that are easy to lose or count twice", () => {
  it("compares both months when a card's bill is the same every month", async () => {
    const month = (m: string) => [...head("199.00", "199.00"), [`05/${m}/2026`, "MUSIC APP,MUMBAI", "MISC", "199.00 Dr"], [`07/${m}/2026`, "BBPS PAYMENT RECEIVED", "199.00 Cr"]];
    world.mails = [mail({ id: "nov", receivedAt: "2026-11-19T06:00:00Z" }, { rows: month("11") }), mail({ id: "dec" }, { rows: month("12") })];
    expect((await check()).body).toMatchObject({ opened: 2, added: 2 });
  });
  it("still uses a statement once when the same one arrives twice", async () => {
    world.mails.push(mail({ id: "copy" }));
    expect((await check()).body).toMatchObject({ opened: 2, added: 3 });
  });
  it("adds a month's fees once, even after the card's replacement starts being used", async () => {
    world.tables.transactions = [alert("book", { amount_inr: 1000, txn_at: "2026-12-01T08:00:00Z", merchant: "Book Shop", card_last4: "7001" })];
    await check();
    world.files[`${UID}/statement-checks.json`] = world.files[`${UID}/statement-checks.json`].replace('"balanced"', '"didnt_balance"');
    world.tables.transactions.push(alert("new", { amount_inr: 60, txn_at: "2026-12-06T08:00:00Z", merchant: "Bakery", card_last4: "7301" }));
    await check();
    expect(added().filter((r) => r.merchant === "Axis Bank Fees")).toHaveLength(1);
  });
  it("says so when all it has for a card cardIQ doesn't know is a fee", async () => {
    world.mails = [mail({ id: "dec" }, { rows: [...head("0.00", "118.00", "9999"), ["06/12/2026", "MARKUP FEE", "118.00 Dr"]] })];
    await check();
    expect(added()).toEqual([]);
    expect(record().dec.concerns.map((c) => c.kind)).toEqual(["unknown_card"]);
  });
  it("saves everything a statement adds in one go, so a failure can't strand half of it", async () => {
    const rows = Array.from({ length: 250 }, (_, i) => ["01/12/2026", `KIOSK ${i},PUNE`, "MISC", "10.00 Dr"]);
    world.mails = [mail({ id: "dec" }, { rows: [...head("0.00", "2,500.00"), ...rows] })];
    await check();
    expect(world.log.filter((l) => l.startsWith("insert"))).toEqual(["insert 250"]);
  });
  it("says so when the card a bank never prints is one cardIQ doesn't know", async () => {
    world.defaults = { indusind: "9999" };
    world.mails = [mail({ id: "ind", from: "creditcard.estatements@indusind.com", subject: "Your IndusInd Bank Credit Card statement for period 24-Nov-26 to 23-Dec-26" },
      { rows: [["Previous Balance"], ["100.00", "600.00"], ["05/12/2026", "CORNER CAFE", "500.00", "DR"]] })];
    await check("indusind");
    expect(record().ind.concerns.map((c) => c.text)).toEqual(["The IndusInd ••9999 statement has charges on card ••9999, which cardIQ doesn't know, so they weren't compared."]);
  });
});

describe("when something breaks half-way", () => {
  it("rows that couldn't be saved leave the statement waiting, never marked as checked", async () => {
    world.failOn = "insert transactions";
    const { status, body } = await check();
    expect(status).toBe(503);
    expect(body.error).toContain("safe to try again");
    expect(record()).toEqual({});
    world.failOn = null;
    expect((await check()).body).toMatchObject({ added: 3 });
  });
  it("saves billed amounts first and the record last", async () => {
    await check();
    expect(world.log).toEqual(["bill", "bill", "bill", "insert 3", "record"]);
  });
  it("keeps trying to save the record, since its rows are already in", async () => {
    world.uploadsToFail = 2;
    expect((await check()).status).toBe(200);
    expect(record().dec.added).toBe(3);
  });
  it("says to connect Gmail when it isn't", async () => {
    world.connected = false;
    expect((await check()).status).toBe(409);
    expect((await get("?part=waiting")).status).toBe(409);
  });
});

describe("what the screen is told", () => {
  it("nothing, when signed out", async () => {
    world.user = null;
    expect([(await get()).status, (await get("?part=waiting")).status, (await check()).status]).toEqual([401, 401, 401]);
  });
  it("one entry per bank, naming the card", async () => {
    world.mails.push(mail({ id: "nov", receivedAt: "2026-11-19T06:00:00Z" }));
    expect((await get("?part=waiting")).body).toEqual({ banks: [{ family: "axis", bank: "Axis", cards: "Magnus ••01", count: 2, months: "Nov and Dec", hints: expect.arrayContaining([expect.objectContaining({ example: PASSWORD })]) }] });
  });
  it("that Gmail couldn't be searched, not that nothing is waiting", async () => {
    world.failOn = "gmail";
    expect(await get("?part=waiting")).toEqual({ status: 503, body: { error: "Couldn’t look for new statements in Gmail." } });
  });
  it("the daily findings, plus whatever a statement unlocked since then showed", async () => {
    const f = (key: string, rule: string, rank: number, amount: number) => ({ key, rule, rank, amount, text: key });
    world.files[`${UID}/controls.json`] = JSON.stringify({ version: 1, user_id: UID, ok: true, ran_at: "2027-01-02T02:15:00Z", waiting: 3,
      findings: [f("small", "billed_higher", 3, 9), f("bill", "bill_due", 1, 50), f("statement:dec:late_fee", "late_fee", 1, 5), f("big", "points_vanished", 1, 900)] });
    const before = (await get()).body;
    expect(before).toMatchObject({ to_check: 3, ran_ok: true, checked: [] });
    // A statement's finding the statement no longer shows is gone, whatever this morning's list said.
    expect((before.look as { key: string; topic: string }[]).map((l) => [l.key, l.topic])).toEqual([["big", "Points"], ["bill", "Bill"], ["small", "Charge"]]);
    await check();
    const after = (await get()).body;
    expect(after.to_check).toBe(2);
    expect((after.look as { key: string }[]).map((l) => l.key)).toEqual(expect.arrayContaining(["statement:dec:late_fee", "bill"]));
    expect(after.checked).toMatchObject([{ key: "dec", bank: "Axis", cards: "Magnus ••7301", result: "balanced", total_due: 2161, no_alert: 1, changes: [
      { on: "2026-12-02", merchant: "Night Diner", amount: 500, kind: "charge" }, { on: "2026-12-05", merchant: "Toy Shop", amount: 250, kind: "refund" }, { merchant: "Axis Bank Fees", amount: 118, kind: "fee" }] }]);
  });
  it("that the checks couldn't load, rather than an empty list", async () => {
    world.files[`${UID}/controls.json`] = "{}";
    expect((await get()).status).toBe(503);
    world.files = { [`${UID}/statement-checks.json`]: JSON.stringify({ version: 1, user_id: "someone else", checks: {} }) };
    expect((await get()).status).toBe(503);
  });
  it("an empty desk before the first daily check", async () => {
    expect((await get()).body).toEqual({ look: [], ran_at: null, ran_ok: false, to_check: null, checked: [] });
  });
});
