import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Real layouts, made-up endings, dates, balances and password.
const PASSWORD = "made-up-password";
const world = vi.hoisted(() => ({
  user: { id: "user-1" } as { id: string } | null,
  connected: true,
  cards: [] as Record<string, unknown>[],
  balances: [] as Record<string, unknown>[],
  mails: [] as { id: string; from: string; subject: string; sentAt: string; files: string[] }[],
  rows: [] as string[],
  files: ["a.pdf"] as string[],
  searched: [] as string[],
  fetched: [] as string[],
  crash: null as Error | null,
  inserted: [] as Record<string, unknown>[],
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: world.user } }) },
    from: (table: string) => {
      const query = {
        select: () => query, eq: () => query, order: () => query,
        insert: async (row: Record<string, unknown>) => { world.inserted.push({ table, ...row }); return { error: null }; },
        then: (done: (value: unknown) => void) => done({ data: table === "cards" ? world.cards : world.balances, error: null }),
      };
      return query;
    },
  }),
}));
vi.mock("@/lib/gmail/mailbox", () => ({
  mailboxOf: async () => (world.connected ? { user: "someone@example.com", pass: "x", open: () => ({
    searchHeaders: async (query: string) => { world.searched.push(query); return world.mails.map((m) => ({ ...m, receivedAt: m.sentAt, date: m.sentAt })); },
    // An attachment's one byte says whether it is locked, as HSBC's terms are not.
    fetchMessage: async (id: string) => { world.fetched.push(id); return { attachments: world.files.map((filename) => ({ filename, mimeType: "application/pdf", getBytes: async () => new Uint8Array([filename.startsWith("Most") ? 0 : 1]) })) }; },
  }) } : null),
  withMailbox: (source: unknown, _ms: number, job: (s: unknown) => unknown) => job(source),
}));
vi.mock("@/lib/statements/statement-mail", () => ({ statementMails: async () => world.mails }));
vi.mock("@/lib/statements/pdf-rows", () => ({
  openPdf: async (bytes: Uint8Array, password: string) => {
    if (world.crash) throw world.crash;
    return bytes[0] === 0 || password === "made-up-password" ? { destroy: async () => {} } : null;
  },
  extractLines: async () => [],
  asRows: () => world.rows,
}));
import { GET, POST } from "./route";

const post = async (body: unknown) => {
  const res = await POST(new Request("http://localhost/api/rewards/statement-balance", { method: "POST", body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json() as Record<string, unknown> };
};
const list = async () => { const res = await GET(); return { status: res.status, body: await res.json() as Record<string, unknown> }; };
const hdfc = (last4 = "7402") => [`A PERSON | Credit Card No. | 123456XXXXXX${last4}`, "Statement Date | 15 Dec, 2026", "Opening Balance | Feature + Bonus Reward | Disbursed | Adjusted/Lapsed",
  "Reward Points", "Points Earned", "1,00,000 | 5,000 | 0 | 500", "1,04,500"];
const UNLOCK = { card_id: "i", password: PASSWORD };

beforeEach(() => {
  Object.assign(world, {
    user: { id: "user-1" }, connected: true, crash: null, inserted: [], rows: hdfc(), files: ["a.pdf"], searched: [], fetched: [],
    cards: [{ id: "i", product_key: "hdfc_infinia", last4: "7402" }, { id: "s", product_key: "hdfc_swiggy", last4: "7806" }],
    balances: [{ card_id: "i", balance: "100000", as_of: "2026-11-15" }],
    mails: [{ id: "mail-1", from: "emailstatements.cards@hdfcbank.bank.in", subject: "Your HDFC Bank Infinia Credit Card Statement", sentAt: "2026-12-16T04:00:00Z", files: ["1234XXXXXXXXXX02_15-12-2026_1.pdf"] }],
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("which statements are waiting", () => {
  it("lists one that is newer than the saved balance, and stops once it's in", async () => {
    expect((await list()).body).toEqual({ statements: [{ card_id: "i", closed_on: "2026-12-15" }] });
    world.balances = [{ card_id: "i", balance: "104500", as_of: "2026-12-15" }];
    expect((await list()).body).toEqual({ statements: [] });
  });
  it("has nothing to list without Gmail or a sign-in", async () => {
    world.connected = false;
    expect(await list()).toEqual({ status: 200, body: { statements: [] } });
    world.user = null;
    expect((await list()).status).toBe(401);
  });
});

describe("a statement whose figure he taps", () => {
  const HSBC = { id: "h", password: PASSWORD };
  const hsbc = () => Object.assign(world, {
    cards: [{ id: "h", product_key: "hsbc_travelone", last4: "7609" }], balances: [],
    mails: [{ id: "oct", from: "creditcardstatement@mail.hsbc.bank.in", subject: "Your HSBC Credit Card statement (HSBC TRAVELONE CREDIT CARD)", sentAt: "2026-10-22T04:00:00Z", files: ["Most Important Terms & Conditions.pdf", "20261022.pdf"] }],
    files: ["Most Important Terms & Conditions.pdf", "20261022.pdf"],
    rows: ["Total Amount Due | 12,345.60", "Reward points summary", "Opening | Earned | Closing", "40,000 | 3,100 | 43,100"],
  });
  it("answers with its points lines and saves nothing by itself", async () => {
    hsbc();
    expect((await list()).body).toEqual({ statements: [{ card_id: "h", closed_on: "2026-10-22" }] });
    const { status, body } = await post({ card_id: HSBC.id, password: PASSWORD });
    expect(status).toBe(200);
    expect(body).toMatchObject({ pick: "balance", base: null, statements: [{ closed_on: "2026-10-22" }] });
    const lines = (body.statements as { lines: { figures: number[] }[] }[])[0].lines;
    expect(lines.flatMap((l) => l.figures)).toEqual([40000, 3100, 43100]);
    expect(world.inserted).toEqual([]);
    expect(JSON.stringify(body)).not.toContain(PASSWORD);
  });
  it("calls a wrong password wrong, though HSBC's unlocked terms open with anything", async () => {
    hsbc();
    expect(await post({ card_id: "h", password: "nope" })).toEqual({ status: 422, body: { error: "That password didn’t open the statement." } });
  });
  it("looks two years back for a card with no balance yet, so what was offered can be opened", async () => {
    hsbc();
    await post({ card_id: "h", password: PASSWORD });
    expect(world.searched[0]).toContain("newer_than:730d");
  });
});

describe("statements that only say what was earned", () => {
  const month = (from: string, to: string) => ({ id: to, from: "credit_cards@icici.bank.in", subject: `ICICI Bank Credit Card Statement for the period  ${from} to ${to}`, sentAt: "2026-12-19T04:00:00Z", files: ["1234XXXXXXXX7508_1_Retail_Emeralde_Private_Metal_A.pdf"] });
  beforeEach(() => {
    // The saved day is measured against today, so the clock stays put.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T06:00:00Z") });
    Object.assign(world, {
      cards: [{ id: "e", product_key: "icici_emeralde_private_metal", last4: "7508" }], balances: [{ card_id: "e", balance: "120000", as_of: "2026-10-20" }],
      mails: [month("November 19 2026", "December 18 2026"), month("October 19 2026", "November 18 2026"), month("September 19 2026", "October 18 2026")],
      files: ["1234XXXXXXXX7508_1_Retail_Emeralde_Private_Metal_A.pdf"], rows: ["Points earned | 1,600"],
    });
  });
  afterEach(() => vi.useRealTimers());
  it("one password opens every month since the saved balance, oldest first", async () => {
    expect((await list()).body).toEqual({ statements: [{ card_id: "e", closed_on: "2026-12-18", count: 2 }] });
    const { body } = await post({ card_id: "e", password: PASSWORD });
    expect(body).toEqual({ pick: "earned", base: { balance: 120000, as_of: "2026-10-20" }, statements: [
      { closed_on: "2026-11-18", lines: [{ text: "Points earned", figures: [1600] }] }, { closed_on: "2026-12-18", lines: [{ text: "Points earned", figures: [1600] }] }] });
    expect(world.fetched).toEqual(["November 18 2026", "December 18 2026"]);
    expect(world.inserted).toEqual([]);
  });
  it("keeps a month with nothing readable in the list, so it can't be skipped unseen", async () => {
    world.rows = ["Total Amount Due | 12,345.60"];
    expect((await post({ card_id: "e", password: PASSWORD })).body).toMatchObject({ statements: [{ closed_on: "2026-11-18", lines: [] }, { closed_on: "2026-12-18", lines: [] }] });
  });
  it("needs a typed balance to start from, and says so before asking the mailbox", async () => {
    world.balances = [];
    expect((await list()).body).toEqual({ statements: [] });
    expect(await post({ card_id: "e", password: PASSWORD })).toMatchObject({ status: 409, body: { error: expect.stringContaining("Type this card’s balance first") } });
    expect(world.searched).toEqual([]);
  });
  it("has nothing left once the balance is as new as the last statement", async () => {
    world.balances = [{ card_id: "e", balance: "123200", as_of: "2026-12-18" }];
    expect((await list()).body).toEqual({ statements: [] });
    expect((await post({ card_id: "e", password: PASSWORD })).status).toBe(404);
  });
  it("a wrong password opens none of them", async () => {
    expect((await post({ card_id: "e", password: "nope" })).status).toBe(422);
  });
});

describe("unlocking one", () => {
  it("saves the balance and its date, and nothing about the password", async () => {
    expect(await post(UNLOCK)).toEqual({ status: 200, body: { balance: 104500, as_of: "2026-12-15" } });
    expect(world.inserted).toEqual([{ table: "reward_balances", user_id: "user-1", card_id: "i", program: "HDFC Reward Points", balance: 104500, as_of: "2026-12-15", source: "parsed", notes: "From the statement you unlocked" }]);
    expect(JSON.stringify(world.inserted)).not.toContain(PASSWORD);
  });
  it("pressing it twice doesn't save twice, and an older statement never replaces a newer balance", async () => {
    world.balances = [{ card_id: "i", balance: "104500", as_of: "2026-12-15" }];
    expect((await post(UNLOCK)).status).toBe(200);
    world.balances = [{ card_id: "i", balance: "90000", as_of: "2026-12-20" }];
    expect((await post(UNLOCK)).body).toEqual({ balance: 90000, as_of: "2026-12-20", already: true });
    expect(world.inserted).toEqual([]);
  });
  it("a wrong password, and a statement it opened but can't trust, say different things", async () => {
    expect(await post({ ...UNLOCK, password: "nope" })).toMatchObject({ status: 422, body: { error: "That password didn’t open the statement." } });
    world.rows = hdfc("9999"); // someone else's card
    expect(await post(UNLOCK)).toMatchObject({ status: 422, body: { error: expect.stringContaining("Type it in instead") } });
    expect(world.inserted).toEqual([]);
  });
  it.each([
    [{ card_id: "i" }, 400], [{ card_id: "i", password: "" }, 400], [{ card_id: "i", password: "x".repeat(101) }, 400], [{ card_id: "i", password: 1234 }, 400],
    [{ card_id: "s", password: PASSWORD }, 400], [{ card_id: "someone-elses", password: PASSWORD }, 400], [null, 400],
  ])("%o is refused", async (body, status) => expect((await post(body)).status).toBe(status));
  it("says when there's no statement or no Gmail", async () => {
    world.mails = [];
    expect((await post(UNLOCK)).status).toBe(404);
    world.connected = false;
    expect((await post(UNLOCK)).status).toBe(409);
  });
  it("never puts the password in a log or an answer when something breaks", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    world.crash = new Error("damaged file");
    const { status, body } = await post(UNLOCK);
    expect(status).toBe(503);
    expect(JSON.stringify([body, said.mock.calls])).not.toContain(PASSWORD);
  });
});
