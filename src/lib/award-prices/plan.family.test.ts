import { describe, expect, it } from "vitest";
import { transferSpecFor } from "@/lib/transfer-partners/cards";
import { MEMBER_RULES } from "@/lib/transfer-partners/member-rules";
import { PROGRAMS, type ProgramKey } from "@/lib/transfer-partners/programs";
import type { AwardPrice } from "./book";
import { bookerOf, coveredTrips, fillStay, planTrip, programSources, topUp, type Option, type Person, type Source, type TopUp, type Wallet } from "./plan";

// Two people's cards and accounts, planned together. Made-up names and
// balances throughout: this repo is public.
const NOW = new Date("2026-12-28T06:00:00Z");
const card = (product: string, balance: number | null, owner?: string): Source =>
  ({ id: `${owner ?? "me"}:${product}`, name: `${owner ? `${owner}’s ` : ""}${product}`, unit: "points", balance, spec: transferSpecFor(product, NOW)!, ...(owner ? { owner } : {}) });
const magnus = (b: number | null, owner?: string) => card("axis_magnus_burgundy", b, owner);
const infinia = (b: number | null, owner?: string) => card("hdfc_infinia", b, owner);
const premier = (b: number | null, owner?: string) => card("hsbc_premier", b, owner);

type Held = Wallet["held"];
const family = (mine: Held, theirs: Held, cards: Source[], extra: Partial<Wallet> = {}): Wallet => ({
  held: mine, family: [{ owner: "Asha", held: theirs }], sources: [...cards, ...programSources(mine, null, true), ...programSources(theirs, "Asha")], ...extra,
});
const price = (program: ProgramKey, points: number, over: Partial<AwardPrice> = {}): AwardPrice => ({
  kind: PROGRAMS[program].kind === "hotel" ? "hotel" : "flight", place: "BLR>SIN", style: "luxury", program, title: "Example", detail: "", stops: 0,
  points, cash: 6000, currency: "INR", moves: false, source_url: "https://example.com", checked_on: "2026-12-27", ...over,
});
const plan = (program: ProgramKey, points: number, units: number, wallet: Wallet) => planTrip([price(program, points)], units, wallet)[0];
const moves = (t: TopUp) => t.moves.map((m) => [m.source.id, m.points, m.hops.map((h) => h.program).join(">"), m.share ? `${m.share.from ?? "me"}→${m.share.to ?? "me"}` : null]);

describe("a programme that lets two people share for free", () => {
  it("tops his Marriott up from Asha's bank card, through Asha's own Marriott account", () => {
    const o = plan("marriott", 60000, 1, family({ marriott: 40000 }, {}, [infinia(500000), premier(100000, "Asha")]));
    expect(o).toMatchObject({ by: null, parts: null, topUp: { gap: 20000, short: 0 } });
    expect(moves(o.topUp)).toEqual([["Asha:hsbc_premier", 20000, "marriott", "Asha→me"]]);
    // Infinia moves 2:1 to Marriott, so doing it alone is shown beside it.
    expect(o.alone).toMatchObject({ source: { id: "me:hdfc_infinia" }, points: 40000 });
  });

  it("adds two saved balances together, to the exact point", () => {
    const o = plan("aeroplan", 50000, 1, family({ aeroplan: 20000 }, { aeroplan: 30000 }, []));
    expect(o.topUp.short).toBe(0);
    expect(o.topUp.moves).toHaveLength(1);
    expect(plan("aeroplan", 50001, 1, family({ aeroplan: 20000 }, { aeroplan: 30000 }, [])).topUp.short).toBe(1);
  });

  it("never sends less than the programme's minimum", () => {
    const o = plan("marriott", 40300, 1, family({ marriott: 40000 }, { marriott: 5000 }, []));
    expect(moves(o.topUp)).toEqual([["program:Asha:marriott", 1000, "", "Asha→me"]]);
    // 999 points can't be sent at all, but his can go the other way.
    expect(topUp("marriott", 40300, 40000, programSources({ marriott: 999 }, "Asha")).short).toBe(300);
    const other = plan("marriott", 40300, 1, family({ marriott: 40000 }, { marriott: 999 }, []));
    expect(other.by).toBe("Asha");
    expect(moves(other.topUp)).toEqual([["program:marriott", 39301, "", "me→Asha"]]);
  });

  it("uses what Asha already holds there before any card, then tops up only the rest", () => {
    const o = plan("marriott", 60000, 1, family({ marriott: 40000 }, { marriott: 15000 }, [infinia(500000)]));
    expect(o.by).toBeNull();
    expect(moves(o.topUp)).toEqual([["program:Asha:marriott", 15000, "", "Asha→me"], ["me:hdfc_infinia", 10000, "marriott", null]]);
    expect(o.alone).toMatchObject({ points: 40000 });
    // Hilton pays 3 for 2 from Premier, but Asha's own Hilton points cost no card points at all.
    const h = plan("hilton", 30000, 1, family({ hilton: 10000 }, { hilton: 20000 }, [premier(90000)]));
    expect(h.topUp.moves.every((m) => m.hops.length === 0)).toBe(true);
  });

  it("keeps his account when either could be topped up from the other", () => {
    const o = plan("aeroplan", 50000, 1, family({ aeroplan: 20000 }, { aeroplan: 45000 }, []));
    expect(o.by).toBeNull();
    expect(moves(o.topUp)).toEqual([["program:Asha:aeroplan", 30000, "", "Asha→me"]]);
  });

  it("books from Asha's account when that needs nothing moved", () => {
    const o = plan("marriott", 60000, 1, family({ marriott: 10000 }, { marriott: 60000 }, [infinia(900000)]));
    expect(o).toMatchObject({ by: "Asha", topUp: { gap: 0, have: 60000 } });
  });

  it("keeps to what one member can send in a year, counting every point sent", () => {
    const t = topUp("marriott", 250000, 120000, [premier(300000, "Asha")]);
    expect(t).toMatchObject({ moves: [], short: 30000, wanted: { over: { per: "year", member: { who: "sender", most: 100000 } } } });
    expect(topUp("marriott", 220000, 120000, [premier(300000, "Asha")]).short).toBe(0);
    // Asha's saved points and Asha's card share the one limit.
    const both = topUp("marriott", 130000, 0, [premier(70000, "Asha"), ...programSources({ marriott: 60000 }, "Asha")]);
    expect(both.short).toBe(30000);
  });

  it("keeps to what one member can receive in a month, whoever sends it", () => {
    const theirs = [...programSources({ radisson: 80000 }, "Asha"), ...programSources({ radisson: 80000 }, "Papa")];
    expect(topUp("radisson", 100000, 0, theirs).short).toBe(0);
    expect(topUp("radisson", 100001, 0, theirs).short).toBe(1);
  });

  it("turns a programme's cap into the card's own points", () => {
    // Magnus moves 5:4 to Radisson, so 1,00,000 Radisson points are 1,25,000 of the card's.
    expect(topUp("radisson", 100000, 0, [magnus(900000, "Asha")])).toMatchObject({ short: 0, moves: [{ points: 125000 }] });
    expect(topUp("radisson", 100001, 0, [magnus(900000, "Asha")]).short).toBe(1);
  });
});

describe("a programme that doesn't", () => {
  it("never adds two people's miles up for one seat", () => {
    const o = plan("krisflyer", 45000, 1, family({ krisflyer: 30000 }, { krisflyer: 30000 }, []));
    expect(o).toMatchObject({ parts: null, topUp: { short: 15000, moves: [] } });
  });

  it("books one seat each instead", () => {
    const o = plan("krisflyer", 45000, 2, family({ krisflyer: 50000 }, { krisflyer: 50000 }, []));
    expect(o.topUp).toMatchObject({ short: 0, moves: [] });
    expect(o.parts!.map((p) => [p.by, p.units, p.total])).toEqual([[null, 1, 45000], ["Asha", 1, 45000]]);
    expect(o.total).toBe(90000);
  });

  it("splits three seats as he covers two and Asha's own card covers the third", () => {
    const o = plan("krisflyer", 45000, 3, family({ krisflyer: 90000 }, {}, [premier(45000, "Asha")]));
    expect(o.parts!.map((p) => [p.by, p.units])).toEqual([[null, 2], ["Asha", 1]]);
    expect(moves(o.topUp)).toEqual([["Asha:hsbc_premier", 45000, "krisflyer", null]]);
    expect(plan("krisflyer", 45000, 3, family({ krisflyer: 90000 }, {}, [premier(44999, "Asha")])).parts).toBeNull();
  });

  it("doesn't split what one account can pay for", () => {
    expect(plan("krisflyer", 45000, 2, family({ krisflyer: 90000 }, { krisflyer: 90000 }, [])).parts).toBeNull();
  });

  it("books separately to save moving card points, and says what one booking would take", () => {
    const o = plan("krisflyer", 45000, 4, family({ krisflyer: 140000 }, { krisflyer: 50000 }, [infinia(200000)]));
    expect(o.parts!.map((p) => [p.by, p.units])).toEqual([[null, 3], ["Asha", 1]]);
    expect(o).toMatchObject({ topUp: { gap: 0, moves: [] }, alone: { source: { id: "me:hdfc_infinia" }, points: 40000 } });
    // One mile short and separate bookings would need a transfer too, so it stays on one.
    const one = plan("krisflyer", 45000, 4, family({ krisflyer: 140000 }, { krisflyer: 44999 }, [infinia(200000)]));
    expect(one).toMatchObject({ parts: null, by: null, topUp: { moves: [{ points: 40000 }] } });
  });

  it("books from Asha's account when Asha's card does it for fewer points, and says what his own would take", () => {
    const o = plan("krisflyer", 45000, 1, family({}, {}, [magnus(900000), premier(50000, "Asha")]));
    expect(o).toMatchObject({ by: "Asha", alone: { points: 56250 } });
    expect(moves(o.topUp)).toEqual([["Asha:hsbc_premier", 45000, "krisflyer", null]]);
  });

  it("spends his own points when it would cost the same either way", () => {
    const o = plan("krisflyer", 45000, 1, family({}, {}, [magnus(100000), magnus(100000, "Asha")]));
    expect(o).toMatchObject({ by: null, alone: null });
    expect(moves(o.topUp)).toEqual([["me:axis_magnus_burgundy", 56250, "krisflyer", null]]);
  });

  it("gives each person their own yearly limit from the bank", () => {
    // 2,00,000 a year at 5:4 is 1,60,000 miles each.
    const w = family({}, {}, [magnus(250000), magnus(250000, "Asha")]);
    expect(plan("krisflyer", 150000, 2, w).parts!.map((p) => p.units)).toEqual([1, 1]);
    expect(plan("krisflyer", 160001, 2, w)).toMatchObject({ parts: null });
  });
});

describe("what isn't known", () => {
  it("never spends a card with no saved balance, only says it could be cheaper", () => {
    const o = plan("krisflyer", 45000, 1, family({}, {}, [magnus(900000), premier(null, "Asha")]));
    expect(moves(o.topUp)).toEqual([["me:axis_magnus_burgundy", 56250, "krisflyer", null]]);
    expect(o.topUp.maybe).toMatchObject({ source: { id: "Asha:hsbc_premier" }, points: 45000 });
    expect(bookerOf(o.topUp.maybe!)).toBe("Asha");
  });
  it("offers the shared way first when the programme allows it", () => {
    const o = plan("marriott", 60000, 1, family({ marriott: 40000 }, {}, [premier(null, "Asha")]));
    expect(o.topUp).toMatchObject({ short: 20000, maybe: { points: 20000, share: { from: "Asha", to: null } } });
  });
});

describe("small rules that differ by person", () => {
  it("uses the booker's own Hilton status for the free fifth night", () => {
    const w = (mine: boolean, asha: boolean): Wallet => ({ ...family({ hilton: 40000 }, { hilton: 40000 }, []), hiltonStatus: mine, family: [{ owner: "Asha", held: { hilton: 40000 }, hiltonStatus: asha }] });
    expect(fillStay("hilton", 10000, 5, w(true, false))).toMatchObject({ by: null, total: 40000 });
    expect(fillStay("hilton", 10000, 5, w(false, true))).toMatchObject({ by: "Asha", total: 40000 });
  });
  it("lists his own covered trips before Asha's", () => {
    const book = [price("krisflyer", 45000), price("jal", 30000, { place: "BLR>TYO" })];
    const trips = coveredTrips(book, "luxury", family({ jal: 30000 }, { krisflyer: 45000 }, []), "BLR");
    expect(trips.map((o) => [o.price.program, o.by])).toEqual([["jal", null], ["krisflyer", "Asha"]]);
  });
  it("plans exactly as before when there is no family", () => {
    const alone: Wallet = { held: { krisflyer: 20000 }, sources: [magnus(900000)] };
    expect(plan("krisflyer", 45000, 1, alone)).toMatchObject({ by: null, parts: null, alone: null, topUp: { gap: 25000, moves: [{ points: 31250 }] } });
  });
});

// The rule that matters most, checked over many wallets: a plan that says it
// works must really work, account by account.
it("never plans something the banks or programmes wouldn't do", () => {
  const amounts = [0, 999, 12000, 48000, 130000, 260000];
  let n = 0, worked = 0;
  const pick = (k: number) => amounts[(k * 7 + n * 5) % amounts.length];
  for (const program of Object.keys(PROGRAMS) as ProgramKey[]) {
    for (let round = 0; round < 40; round++) {
      n++;
      const held: Record<string, Held> = { me: { [program]: pick(1), marriott: pick(2) }, Asha: { [program]: pick(3), marriott: pick(4) } };
      const cards = [magnus(pick(5)), infinia(pick(6)), premier(pick(7), "Asha"), magnus(pick(8), "Asha")];
      const units = 1 + (round % 4);
      const o: Option = plan(program, 1000 + round * 3700, units, family(held.me, held.Asha, cards));
      if (o.topUp.short > 0) continue;
      worked++;
      const parts = o.parts ?? [{ by: o.by, units, total: o.total, topUp: o.topUp }];
      expect(parts.reduce((s, p) => s + p.units, 0)).toBe(units);
      const used = new Map<string, number>();
      for (const p of parts) {
        const have = held[p.by ?? "me"][program] ?? 0;
        expect(have + p.topUp.moves.reduce((s, m) => s + m.lands, 0)).toBeGreaterThanOrEqual(p.total);
        for (const m of p.topUp.moves) {
          used.set(m.source.id, (used.get(m.source.id) ?? 0) + m.points);
          const owner: Person = m.source.owner ?? null;
          expect(bookerOf(m)).toBe(p.by);
          expect(!!m.share).toBe(owner !== p.by);
          if (m.share) expect(MEMBER_RULES[program].share).toBeDefined();
        }
        for (const cap of MEMBER_RULES[program].share?.caps ?? []) {
          expect(p.topUp.moves.filter((m) => m.share).reduce((s, m) => s + m.lands, 0)).toBeLessThanOrEqual(cap.points);
        }
      }
      for (const s of [...cards, ...programSources(held.me, null, true), ...programSources(held.Asha, "Asha")]) expect(used.get(s.id) ?? 0).toBeLessThanOrEqual(s.balance!);
    }
  }
  expect(worked).toBeGreaterThan(300);
});
