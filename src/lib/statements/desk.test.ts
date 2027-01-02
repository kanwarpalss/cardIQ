// Every card ending, shop and amount is made up.
import { describe, expect, it } from "vitest";
import type { StatementChecks } from "./checks";
import { banksToCheck, checkedStatements, printedCardName, worthALook, type DeskCard } from "./desk";

const cards: DeskCard[] = [
  { last4: "7402", product_key: "hdfc_infinia", nickname: null },
  { last4: "7817", product_key: "hdfc_swiggy", nickname: " Food card " },
  { last4: "7301", product_key: "axis_magnus_burgundy", nickname: null },
];
const chains = [["7111", "7402"]];

describe("the name KP knows a card by", () => {
  it.each([
    ["02", "hdfc", "Infinia ••02"], ["7402", "hdfc", "Infinia ••7402"],
    ["11", "hdfc", "Infinia ••11"], // the number it replaced
    ["17", "hdfc", "Food card ••17"],
    ["02", "axis", "••02"], ["99", "hdfc", "••99"], // no such card at that bank: no guess
  ])("••%s at %s is %s", (digits, family, name) => expect(printedCardName(digits, family, cards, chains)).toBe(name));
  it("gives digits, not a guess, when two cards end the same way", () => {
    expect(printedCardName("02", "hdfc", [...cards, { last4: "9902", product_key: "hdfc_diners", nickname: null }], chains)).toBe("••02");
  });
});

describe("banks waiting for a password", () => {
  const w = (family: string, label: string, received_on: string) => ({ id: label + received_on, family, label, received_on });
  it("is one entry per bank, busiest first, with its own password rule", () => {
    const out = banksToCheck([w("au", "AU CheQ", "2026-11-20"), w("hdfc", "HDFC ••02", "2026-11-16"), w("hdfc", "HDFC ••17", "2026-11-20"), w("hdfc", "HDFC ••02", "2026-12-16"), w("idfc", "IDFC", "2026-12-16")], cards, chains);
    expect(out.map((b) => [b.bank, b.cards, b.count, b.months, b.hints.length])).toEqual([
      ["HDFC", "Infinia ••02 and Food card ••17", 3, "Nov and Dec", 2], ["AU", "CheQ", 1, "Nov", 1], ["IDFC", "", 1, "Dec", 0]]);
  });
  it("is empty when nothing waits", () => expect(banksToCheck([], cards, chains)).toEqual([]));
});

it("lists what each statement added, telling fees, refunds and charges apart", () => {
  const one = (gmail_id: string, received_on: string) => ({ gmail_id, family: "hdfc", cards: ["7402"], received_on, result: "balanced", total_due: 10, lines: 4, added: 4, concerns: [{ key: "k", kind: "no_alert", amount: 1, text: "t" }], checked_at: "x" });
  const checks = { version: 1, user_id: "u", checks: { a: one("a", "2026-11-16"), b: one("b", "2026-12-16") } } as StatementChecks;
  const row = (id: string, key: string, txn_type: string) => ({ id, gmail_message_id: key, txn_at: "2026-11-30T20:00:00Z", merchant: null, amount_inr: "12.50", txn_type });
  const out = checkedStatements(checks, [row("1", "stmt:b:abc", "debit"), row("2", "stmt:b:def", "credit"), row("3", "stmt:b:fees:7402", "debit"), row("4", "stmt:b:fees:7402:cr", "credit"), row("5", "stmt:gone:x", "debit")], cards, chains);
  expect(out.map((c) => c.key)).toEqual(["b", "a"]);
  expect(out[0]).toMatchObject({ cards: "Infinia ••7402", no_alert: 1 });
  expect(out[0].changes.map((c) => c.kind).sort()).toEqual(["charge", "fee", "fee_back", "refund"]);
  // Nearly midnight in London is already the next day in India.
  expect(out[0].changes[0]).toMatchObject({ on: "2026-12-01", amount: 12.5, merchant: "An unnamed shop" });
  expect(out[1].changes).toEqual([]);
});

it("puts the most urgent first and says each thing once", () => {
  const f = (key: string, rule: string, rank: 1 | 2 | 3, amount: number) => ({ key, rule, rank, amount, text: key });
  const out = worthALook([f("c", "billed_higher", 3, 999), f("a", "bill_missed", 1, 5), f("b", "untracked_card", 2, 50), f("a", "bill_missed", 1, 5), f("d", "fx_fee_high", 1, 70), f("e", "refund_missing", 1, 1), f("g", "points_stuck", 1, 0)]);
  expect(out.map((l) => [l.key, l.topic])).toEqual([["d", "Fee"], ["a", "Bill"], ["e", "Refund"], ["g", "Points"], ["b", "Card"], ["c", "Charge"]]);
});
