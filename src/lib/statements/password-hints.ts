// What each bank says its statement password is made of, shown beside the
// password box in Points → My points and Cards → Statements. Words only: nothing typed comes here.
//
// Where each rule is stated (checked 1 Jan 2027):
//   Axis   the statement email, December 2026: name + birth day and month, or name + card digits
//   HDFC   the statement email, September 2025: the same two. Later emails leave the rule out
//   ICICI  the statement email, December 2026: name in small letters + birth day and month
//   HSBC   the statement email, October 2026: birth date as DDMMYY + the card's last 6 digits
//   IndusInd  the statement email, November 2026: name in small letters + birth day and month
//   AU     the statement email, November 2026: name in capitals + birth day and month
// passwords.ts builds passwords to the same rules; password-hints.test.ts keeps the two in step.

import { bankOf } from "./families";
import { passwordCandidates } from "./passwords";

export type PasswordHint = { rule: string; /** Made up, never anyone's real password. */ example: string };

const SAMPLE = { name4: "Ravi", dob: "05071980", last6: "123456" };

/** Every password form the bank accepts for this card, easiest first. */
export function passwordHints(card: { product_key: string; last4: string; owner: string | null }): PasswordHint[] {
  const bank = bankOf(card.product_key);
  const whose = card.owner ? `${card.owner}’s` : "your";
  const name = `First 4 letters of ${whose} name as printed on the card`;
  const birthday = `${card.owner ? "their" : "your"} birth day and month`;
  const example = (pick: (p: string) => boolean) =>
    passwordCandidates(bank, { name4: SAMPLE.name4, dob: SAMPLE.dob, last4s: [card.last4], last6s: [SAMPLE.last6] }).find(pick) ?? "";

  if (bank === "axis" || bank === "hdfc") {
    return [
      { rule: `${name}, in CAPITALS, then ${birthday}`, example: example((p) => p.endsWith("0507")) },
      { rule: `The same 4 letters, then the card’s last 4 digits`, example: example((p) => p.endsWith(card.last4)) },
    ];
  }
  if (bank === "au") return [{ rule: `${name}, in CAPITALS, then ${birthday}`, example: example(() => true) }];
  if (bank === "icici" || bank === "indusind") return [{ rule: `${name}, in small letters, then ${birthday}`, example: example(() => true) }];
  if (bank === "hsbc") {
    return [{ rule: `${card.owner ? `${card.owner}’s` : "Your"} birth date as day, month and 2-digit year, then the card’s last 6 digits`, example: example(() => true) }];
  }
  return [];
}
