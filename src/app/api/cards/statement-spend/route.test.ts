import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { StatementAccount } from "@/lib/statement-spend";
import type { StatementMail } from "@/lib/statements/email-dates";

const world = vi.hoisted(() => ({
  user: { id: "user-1" } as { id: string } | null,
  cards: [] as Record<string, unknown>[],
  settings: null as Record<string, unknown> | null,
  mails: null as unknown,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: world.user } }) },
    from: (table: string) => {
      const query = {
        select: () => query, eq: () => query, order: () => query,
        maybeSingle: async () => ({ data: world.settings, error: null }),
        then: (done: (value: unknown) => void) => done({ data: table === "cards" ? world.cards : [], error: null }),
      };
      return query;
    },
  }),
}));
vi.mock("@/lib/crypto", () => ({ decrypt: (value: string) => value }));
vi.mock("@/lib/private-details", () => ({ reissuedCards: () => [], privateDetails: () => ({}) }));
vi.mock("@/lib/card-spend-data", () => ({
  SPEND_CARD_COLUMNS: "id",
  loadSpendTransactions: async () => ({ rows: [], error: null }),
}));
vi.mock("@/lib/statements/statement-mail", () => ({
  statementMails: async () => { if (!world.mails) throw new Error("mailbox down"); return world.mails; },
}));
import { GET } from "./route";

const ask = async (query = "") => {
  const res = await GET(new Request(`http://localhost/api/cards/statement-spend${query}`));
  return { status: res.status, body: await res.json() as { accounts?: StatementAccount[]; error?: string } };
};
const card = (id: string, last4: string, product_key: string) => ({ id, last4, product_key, nickname: null, anniversary_date: null });
const mail: StatementMail = {
  from: "emailstatements.cards@hdfcbank.bank.in", subject: "Your HDFC Bank Infinia Credit Card Statement",
  sentAt: "2026-11-16T04:00:00Z", files: ["1234XXXXXXXXXX11_15-11-2026_001.pdf"],
};

afterEach(() => vi.useRealTimers());
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-20T06:00:00Z") });
  world.user = { id: "user-1" };
  world.cards = [card("card-a", "1111", "hdfc_infinia"), card("card-b", "2222", "hsbc_premier")];
  world.settings = { gmail_user: "someone@example.com", gmail_app_password_encrypted: "locked" };
  world.mails = [mail];
});

it("reads the closing date from the email and leaves only the unnamed card without one", async () => {
  const { status, body } = await ask();
  expect(status).toBe(200);
  const [named, unnamed] = ["card-a", "card-b"].map(id => body.accounts!.find(account => account.card.id === id)!);
  expect(named.source).toBe("email");
  expect(named.periods[0]).toMatchObject({ value: "current", from: "2026-11-16", to: "2026-11-20" });
  expect(unnamed).toMatchObject({ source: null, periods: [] });
});

it("says Gmail failed instead of asking for dates", async () => {
  world.mails = null;
  const { status, body } = await ask();
  expect(status).toBe(503);
  expect(body.error).toMatch(/Gmail.*retry/i);
  expect(body.accounts).toBeUndefined();
});

it("points to Settings when Gmail isn't connected", async () => {
  world.settings = null;
  expect(await ask()).toMatchObject({ status: 409, body: { error: expect.stringContaining("Connect Gmail") } });
});

it("uses a typed day only for a card no email names, and ignores bad or unknown ones", async () => {
  const { body } = await ask("?day=card-a:3&day=card-b:22&day=card-x:5&day=card-b:99");
  expect(body.accounts!.map(account => [account.card.id, account.source])).toEqual(
    expect.arrayContaining([["card-a", "email"], ["card-b", "typed"]]));
  expect((await ask("?day=card-b:0")).body.accounts!.find(account => account.card.id === "card-b")!.source).toBeNull();
});

it("needs a signed-in person", async () => {
  world.user = null;
  expect((await ask()).status).toBe(401);
});
