import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isRepeat, voucherKey, withoutRepeats } from "./voucher-repeats";
import { saveVouchers } from "./rewards/sync";
import { planOrderWorkflow } from "./order-workflow";
import type { NormalizedMessage } from "./gmail/mail-source";

const row = (id: string, p: object = {}) => ({ id, code: "MADEUP0001", brand_key: "shell", face_value: 1000, purchased_at: "2026-05-01T10:00:00Z", ...p });

describe("one code is one voucher", () => {
  it("keeps the first email's row whatever order they arrive in", () => {
    const rows = [row("reply", { purchased_at: "2026-08-14T10:00:00Z" }), row("original"), row("resent", { purchased_at: "2026-05-01T10:04:00+00:00" })];
    expect(withoutRepeats(rows).map(r => r.id)).toEqual(["original"]);
    expect(withoutRepeats([...rows].reverse()).map(r => r.id)).toEqual(["original"]);
  });
  it("ignores spacing, case and how the database writes the value", () => {
    expect(withoutRepeats([row("a"), row("b", { code: " madeup0001 ", face_value: "1000.00", purchased_at: "2026-05-02T10:00:00Z" })])).toHaveLength(1);
  });
  it.each([{ face_value: 500 }, { brand_key: "bigbasket" }, { code: "MADEUP0002" }])("never hides a different voucher: %j", p => {
    expect(withoutRepeats([row("a"), row("b", p)])).toHaveLength(2);
  });
  it.each([null, "", "  "])("never merges vouchers that have no code (%j)", code => {
    expect(withoutRepeats([row("a", { code }), row("b", { code })])).toHaveLength(2);
  });
  it("breaks an exact tie the same way every time", () => {
    expect(withoutRepeats([row("b"), row("a")]).map(r => r.id)).toEqual(["a"]);
    expect(withoutRepeats([])).toEqual([]);
    expect(voucherKey({ brand_key: "x", face_value: 1 })).toBeNull();
  });
  it("still saves the original when a newer copy was read first", () => {
    const newer = row("copy", { purchased_at: "2026-08-14T10:00:00Z" });
    expect(isRepeat(row("original"), [newer])).toBe(false);
    expect(isRepeat(newer, [row("original")])).toBe(true);
    expect(isRepeat(row("x", { code: null }), [row("y", { code: null })])).toBe(false);
  });
});

const confirmation = "SHOPPING VOUCHER(S) PURCHASED Item Name E-Voucher T&Cs Shell E-Voucher INR 1000 " +
  "Voucher Code : MADEUP0001 Denomination : 1000 Date of Expiry : 01 May 2027 ";
const mail = (id: string, from: string, subject: string, at: string): NormalizedMessage =>
  ({ id, from, subject, internalDate: Date.parse(at), textBody: confirmation, htmlBody: "", dateHeader: null, snippet: "", attachments: [] });
function store() {
  const saved: Record<string, unknown>[] = [];
  const upsert = vi.fn((r: Record<string, unknown>) => ({ select: async () => { const s = { ...r, id: `row${saved.length}` }; saved.push(s); return { data: [s], error: null }; } }));
  return { saved, upsert, sb: { from: () => ({ upsert }) } as unknown as SupabaseClient };
}

it("a support reply quoting the confirmation doesn't buy the voucher again", async () => {
  const { sb, saved } = store();
  const existing: Parameters<typeof saveVouchers>[4] = [];
  const read = (m: NormalizedMessage) => saveVouchers(sb, "user", m, m.textBody, existing, true);
  expect(await read(mail("m1", "donotreply@ishoprewards.com", "Your Shopping Voucher Booking", "2026-05-01T10:00:00Z"))).toBe(1);
  expect(await read(mail("m2", "support@ishoprewards.com", "Re: Your Shopping Voucher Booking", "2026-08-14T10:00:00Z"))).toBe(0);
  expect(saved.map(r => r.gmail_message_id)).toEqual(["m1"]);
});

it("repeats add no spendable balance and are left untouched by matching", () => {
  const voucher = (id: string, mailId: string, at: string) => ({ id, gmail_message_id: mailId, code: "MADEUP0001", brand_key: "bigbasket",
    face_value: 1000, purchased_at: at, txn_id: null, match_confidence: null });
  const order = { id: "o", source: "bigbasket" as const, kind: "order" as const, gmail_message_id: "mail:o", merchant_name: "BigBasket", order_ref: "made-up-1",
    total_amount: 2000, card_paid_amount: null, voucher_paid_amount: 2000, voucher_brand_key: null, payment_evidence: "email" as const,
    order_at: "2026-09-10T10:00:00Z", items: [{ name: "Made-up rice" }], txn_id: null, review_status: "unmatched", match_confidence: null, duplicate_of: null, voucher_draws: [] };
  const plan = planOrderWorkflow({ orders: [order], txns: [], vouchers: [voucher("first", "m1", "2026-05-01T10:00:00Z"), voucher("again", "m2", "2026-08-14T10:00:00Z")] });
  expect(plan.vouchers.map(v => v.id)).toEqual(["first"]);
  expect(plan.orders[0].voucher_draws?.map(d => [d.voucherId, d.amount])).toEqual([["first", 1000]]);
});

// Hiding repeats only works if every place that lists vouchers does it.
it("every reader of the voucher ledger drops repeats", () => {
  const root = join(__dirname, "..", "..");
  const files = (dir: string): string[] => readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) && !name.includes(".test.") ? [path] : [];
  });
  // Reads that can't show or spend a repeat: looked up by id, or only rows
  // linked to a card charge, which repeats never are.
  const exempt = ["src/lib/rewards/wallet-alerts.ts", "src/app/api/transactions/all/route.ts",
    "scripts/reconcile-amazon-pay-gift-card.ts", "scripts/rewards-sync.ts", "scripts/statements-reconcile.ts", "src/lib/order-workflow-store.ts"];
  const readers = [...files(join(root, "src")), ...files(join(root, "scripts"))]
    .filter(path => /(?:from|allRows<VoucherRow>|pages|rows)\((?:\w+, )*(?:userId, )?"vouchers"/.test(readFileSync(path, "utf8")))
    .map(path => path.slice(root.length + 1)).filter(path => !exempt.includes(path));
  expect(readers.length).toBeGreaterThanOrEqual(4);
  expect(readers.filter(path => !/withoutRepeats\(|isRepeat\(/.test(readFileSync(join(root, path), "utf8")))).toEqual([]);
});
