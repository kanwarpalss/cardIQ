import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./supabase/client", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: null } }) } }) }));
import { createHiddenStore, REWARDS_ALERTS, signInOf } from "./hidden-alerts";

let disk: Record<string, string>;
let onStorage: ((e: { key: string }) => void) | null;
beforeEach(() => {
  disk = {};
  onStorage = null;
  vi.stubGlobal("localStorage", { getItem: (k: string) => disk[k] ?? null, setItem: (k: string, v: string) => { disk[k] = v; }, removeItem: (k: string) => { delete disk[k]; } });
  vi.stubGlobal("window", { addEventListener: (_: string, l: typeof onStorage) => { onStorage = l; }, removeEventListener: () => { onStorage = null; } });
});
/** Opens the app as one sign-in, and waits for it to settle. */
const open = async (signIn: string | null | Error) => {
  const store = createHiddenStore(async () => { if (signIn instanceof Error) throw signIn; return signIn; });
  const heard = vi.fn();
  const leave = store.subscribe(heard);
  await new Promise((r) => setTimeout(r, 0));
  return { ...store, heard, leave, hidden: () => [...store.get()].sort() };
};

describe("hiding an alert", () => {
  it("lasts through reloads and token refreshes of the same sign-in", async () => {
    (await open("monday")).hide("bill", "points");
    expect((await open("monday")).hidden()).toEqual(["bill", "points"]);
    expect((await open("monday")).hidden()).toEqual(["bill", "points"]);
  });
  it("ends at the next sign-in, and that stays so", async () => {
    (await open("monday")).hide("bill");
    const next = await open("friday");
    expect(next.hidden()).toEqual([]);
    next.hide("refund");
    expect((await open("friday")).hidden()).toEqual(["refund"]);
  });
  it("holds when the sign-in can't be read, rather than bringing everything back", async () => {
    (await open("monday")).hide("bill");
    expect((await open(null)).hidden()).toEqual(["bill"]);
    expect((await open(new Error("offline"))).hidden()).toEqual(["bill"]);
    expect((await open("monday")).hidden()).toEqual(["bill"]);
  });
  it("keeps one hidden in the moment before the sign-in was known", async () => {
    (await open("monday")).hide("old");
    let answer = (_: string) => {};
    const store = createHiddenStore(() => new Promise((r) => { answer = r; }));
    store.subscribe(() => {});
    store.hide("new");
    answer("friday");
    await new Promise((r) => setTimeout(r, 0));
    expect([...store.get()]).toEqual(["new"]);
  });
  it("can be undone", async () => {
    const s = await open("monday");
    s.hide("bill", "points");
    s.show("bill");
    expect(s.hidden()).toEqual(["points"]);
    expect((await open("monday")).hidden()).toEqual(["points"]);
  });
  it("reaches other open tabs at once", async () => {
    const a = await open("monday"), listener = onStorage!;
    (await open("monday")).hide("bill");
    a.heard.mockClear();
    listener({ key: "something else" });
    expect(a.heard).not.toHaveBeenCalled();
    listener({ key: "cardiq:hidden-alerts" });
    expect(a.hidden()).toEqual(["bill"]);
    expect(a.heard).toHaveBeenCalled();
  });
  it("carries over rewards alerts hidden the old way, for this sign-in only", async () => {
    disk["cardiq-rewards:in-app-hidden"] = "1";
    expect((await open("monday")).hidden()).toEqual([REWARDS_ALERTS]);
    expect(disk["cardiq-rewards:in-app-hidden"]).toBeUndefined();
    expect((await open("friday")).hidden()).toEqual([]);
  });
  it.each(["not json", "[]", "null", '{"ids":"x"}', '{"ids":[1,null]}'])("survives a damaged note: %s", async (raw) => {
    disk["cardiq:hidden-alerts"] = raw;
    const s = await open("monday");
    expect(s.hidden()).toEqual([]);
    s.hide("bill");
    expect((await open("monday")).hidden()).toEqual(["bill"]);
  });
  it("still works for this page when the browser won't store anything", async () => {
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); }, removeItem: () => { throw new Error("blocked"); } });
    const s = await open("monday");
    s.hide("bill");
    expect(s.hidden()).toEqual(["bill"]);
  });
});

describe("reading the sign-in from a token", () => {
  const token = (o: object) => `a.${Buffer.from(JSON.stringify(o)).toString("base64url")}.c`;
  it("finds its id", () => expect(signInOf(token({ session_id: "s-1", name: "Zoë ✓?>" }))).toBe("s-1"));
  it.each([null, undefined, "", "abc", "a.b.c", token({}), token({ session_id: 5 })])("is null for %j", (t) => expect(signInOf(t)).toBeNull());
});
