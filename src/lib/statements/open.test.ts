// Opens a really locked PDF with the real library. fixtures/locked-statement.pdf is a
// one-page Axis-style statement made for this test: nobody's card, shops or money.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { passwordTries, readStatementMail, type StatementFile } from "./open";

const PASSWORD = "RAVI0507"; // the made-up one shown as the example on the screen
const locked = new Uint8Array(readFileSync(join(__dirname, "fixtures/locked-statement.pdf")));
const file = (filename: string, bytes = locked): StatementFile => ({ filename, getBytes: async () => bytes });
const mail = { gmail_id: "m1", family: "axis", subject: "Your Axis Bank Credit Card Statement", date: "2026-12-19T06:00:00Z" };

describe("a locked statement", () => {
  it("opens with its password and adds up to the bank's own total", async () => {
    const read = await readStatementMail(mail, [file("Credit Card Statement.pdf")], [PASSWORD]);
    expect(read).toHaveLength(1);
    const [s] = read as Exclude<typeof read, "locked">;
    expect(s.tie.ok).toBe(true);
    expect(s.cardLast4s).toEqual(["7301"]);
    expect(s.lines.map((l) => [l.date, l.amount, l.direction])).toEqual([
      ["2026-12-01", 1000, "debit"], ["2026-12-05", 250, "credit"], ["2026-12-06", 500, "debit"], ["2026-12-06", 118, "debit"], ["2026-12-07", 100, "credit"]]);
  });
  it("stays shut for any other password, or none", async () => {
    for (const wrong of ["RAVI0508", "ravi", " "]) expect(await readStatementMail(mail, [file("Statement.pdf")], passwordTries(wrong))).toBe("locked");
    expect(await readStatementMail(mail, [file("Statement.pdf")], [])).toBe("locked");
  });
  it("opens when a phone keyboard changed the capitals", async () => {
    expect(await readStatementMail(mail, [file("Statement.pdf")], passwordTries("Ravi0507 "))).toHaveLength(1);
  });
  it("is damaged, not locked, when the file is cut short", async () => {
    await expect(readStatementMail(mail, [file("Statement.pdf", locked.slice(0, 900))], [PASSWORD])).rejects.toThrow();
  });
  it("is named in the error when the email has none", async () => {
    await expect(readStatementMail(mail, [file("Most Important Terms.pdf"), file("logo.png")], [PASSWORD])).rejects.toThrow("no statement PDF");
  });
});

it("tries what was typed first, and never the same thing twice", () => {
  expect(passwordTries("Ravi0507 ")).toEqual(["Ravi0507 ", "Ravi0507", "RAVI0507", "ravi0507"]);
  expect(passwordTries("050100654321")).toEqual(["050100654321"]);
});
