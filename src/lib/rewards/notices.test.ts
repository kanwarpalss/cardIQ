import { expect, it } from "vitest";
import { readRewardNotice } from "./notices";
const source = { id: "a1", title: "Reward reminder", at: "2026-12-08T12:00:00Z", url: "https://mail.google.com/mail/u/0/#all/a1" };
const now = new Date("2026-12-09T10:00:00Z");
it("preserves the specific legacy USD reward deadline without assuming the amount is unused", () => {
  expect(readRewardNotice("reply@e.thenorthface.com", source.title, "Don't forget to use your $40 reward. Expires 01.17.2027.", source, now))
    .toMatchObject({ on: "2027-01-17", title: expect.stringContaining("US$40"), detail: expect.stringContaining("unused amount is unknown") });
});
it("refuses impossible dates and lookalike senders", () => {
  const body = "Use your $40 reward. Expires 02.31.2027.";
  expect(() => readRewardNotice("reply@thenorthface.com", "Reward", body, source, now)).toThrow();
  expect(readRewardNotice("reply@thenorthface.com.evil.test", "Reward", body, source, now)).toBeNull();
});
it("records earned-credit activity without misreading the amount as a whole balance", () => {
  expect(readRewardNotice("alerts@indigobluchipalerts.goindigo.in", "IndiGo BluChips Earned", "BluChips have been credited 6 123456789 Points Conversion", source, now))
    .toMatchObject({ title: expect.stringContaining("total balance unknown") });
});
