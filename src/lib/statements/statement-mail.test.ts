import { beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({ down: false, looks: 0 }));
vi.mock("../gmail/mail-source", () => ({ ImapSource: class {
  searchHeaders = async () => {
    world.looks++;
    if (world.down) throw new Error("login refused");
    return [{ id: `look-${world.looks}`, from: "bank@example.com", subject: "Statement", receivedAt: "2026-12-19T06:00:00Z", files: [] }];
  };
  close = async () => {};
} }));
import { recentCardStatementMails, statementMails } from "./statement-mail";

const T = Date.parse("2027-01-02T06:00:00Z"), HOUR = 3600_000;
beforeEach(() => { Object.assign(world, { down: false, looks: 0 }); vi.spyOn(console, "error").mockImplementation(() => {}); });

describe("looking for statement emails", () => {
  it("looks once for everyone who asks at the same time, and again when the look is old", async () => {
    await Promise.all([statementMails("a", "p", T), statementMails("a", "p", T)]);
    await statementMails("a", "p", T + 5 * HOUR);
    expect(world.looks).toBe(1);
    await statementMails("a", "p", T + 7 * HOUR);
    expect(world.looks).toBe(2);
  });
  it("gives everyone waiting the last good answer when Gmail fails, and tries again next time", async () => {
    const good = await statementMails("b", "p", T);
    world.down = true;
    expect(await Promise.all([statementMails("b", "p", T + 7 * HOUR), statementMails("b", "p", T + 7 * HOUR)])).toEqual([good, good]);
    world.down = false;
    expect(await statementMails("b", "p", T + 7 * HOUR)).not.toEqual(good);
  });
  it("says so when Gmail fails and there is nothing to fall back on", async () => {
    world.down = true;
    await expect(statementMails("c", "p", T)).rejects.toThrow("login refused");
    await expect(recentCardStatementMails("c", "p", T)).rejects.toThrow("login refused");
  });
});
