import { describe, expect, it } from "vitest";
import { unlockFlow } from "./unlock-flow";

// Made-up cardholders and cards; each fake statement opens with one password.
type Doc = { family: string; secret: string; card: string };
const axis = (n: number): Doc => ({ family: "axis", secret: "ABCD0501", card: `axis ${n}` });
const hdfc: Doc = { family: "hdfc", secret: "ABCD1111", card: "hdfc 1111" };
const spouse: Doc = { family: "icici", secret: "wxyz3112", card: "icici spouse" };
const hsbc: Doc = { family: "hsbc", secret: "050100654321", card: "hsbc" };
const odd: Doc = { family: "citi", secret: "n0t-derivable", card: "citi" };

function run(pending: Doc[], answers: string[], knownLast4s = ["1111"]) {
  const asked: string[] = [];
  const said: string[] = [];
  const opened: Doc[] = [];
  const queue = [...answers];
  const done = unlockFlow<Doc>({
    pending,
    knownLast4s,
    label: (d) => d.card,
    say: (l) => said.push(l),
    ask: async (p) => {
      asked.push(p);
      return queue.shift() ?? "";
    },
    tryOpen: async (d, passwords) => {
      if (!passwords.includes(d.secret)) return false;
      opened.push(d);
      return true;
    },
  });
  return done.then((r) => ({ ...r, asked, said, opened, unused: queue }));
}

describe("unlockFlow", () => {
  it("asks only for the name and date of birth when those open every bank's statements", async () => {
    const r = await run([axis(1), axis(2), hdfc], ["Abcd", "05012000"]);
    expect(r.opened).toHaveLength(3);
    expect(r.asked).toHaveLength(2); // no "anyone else?", no card digits, no passwords
    expect(r.stillLocked).toEqual([]);
  });

  it("asks for another cardholder only after something stays locked, and then only tries them on what's left", async () => {
    const r = await run([axis(1), spouse], ["Abcd", "05012000", "Wxyz", "31121985", ""]);
    expect(r.opened.map((d) => d.card)).toEqual(["axis 1", "icici spouse"]);
    expect(r.asked).toHaveLength(4);
    expect(r.asked[2]).toMatch(/Another cardholder/);
    expect(r.stillLocked).toEqual([]);
  });

  it("asks for card digits only when people's names and birthdays weren't enough (HSBC's last 6)", async () => {
    const r = await run([axis(1), hsbc], ["Abcd", "05012000", "", "654321"]);
    expect(r.opened.map((d) => d.card)).toEqual(["axis 1", "hsbc"]);
    expect(r.asked[3]).toMatch(/Card digits/);
    expect(r.asked).toHaveLength(4);
  });

  it("falls back to a typed password per card, and records a skip when Return is pressed", async () => {
    const opens = await run([odd], ["Abcd", "05012000", "", "", "n0t-derivable"]);
    expect(opens.opened).toEqual([odd]);
    const skips = await run([odd], ["Abcd", "05012000", "", "", ""]);
    expect(skips.stillLocked).toEqual([odd]);
    expect(skips.skipped).toEqual(["citi (1 file)"]);
  });

  it("re-asks a malformed extra cardholder instead of giving up", async () => {
    const r = await run([spouse], ["Abcd", "05012000", "Wx", "Wxyz", "31121985", ""]);
    expect(r.opened).toEqual([spouse]);
  });

  it("opens nothing on a bad first answer", async () => {
    for (const answers of [["Abc", "05012000"], ["Abcd", "31022000"], ["", ""]]) {
      const r = await run([axis(1)], answers);
      expect(r.invalid).toBe(true);
      expect(r.opened).toEqual([]);
    }
  });

  it("never prints what was typed", async () => {
    const r = await run([axis(1), spouse, odd], ["Abcd", "05012000", "Wxyz", "31121985", "", "1234", "n0t-derivable"]);
    const out = r.said.join("\n");
    for (const secret of ["Abcd", "ABCD", "05012000", "Wxyz", "31121985", "n0t-derivable", "0501", "1234"]) expect(out).not.toContain(secret);
  });
});
