// Which Avios programmes really link to each other. Until 28 Dec 2026 the app
// treated all four as one pool and told KP to move Finnair Avios straight to
// Qatar, a transfer neither airline offers: Finnair's own page says a Finnair
// Plus account can't be linked to Privilege Club, and Head for Points says
// Qatar links to British Airways only.
import { describe, expect, it } from "vitest";
import { BRIDGES, type ProgramKey } from "./programs";
import { TRANSFER_SPECS } from "./cards";
import { convertAlong, pathsTo, twoStepOptions, betterIndirect } from "./math";

const linked = (a: ProgramKey, b: ProgramKey) => BRIDGES.some((x) => x.from === a && x.to === b);
const programs = (card: string, target: ProgramKey) =>
  pathsTo(TRANSFER_SPECS[card], target)[0]?.hops.map((h) => h.program);

describe("Avios links", () => {
  it("joins British Airways to all three others, and Iberia to Finnair, both ways", () => {
    for (const [a, b] of [["ba_avios", "qatar_avios"], ["ba_avios", "iberia"], ["ba_avios", "finnair"], ["iberia", "finnair"]] as [ProgramKey, ProgramKey][]) {
      expect(linked(a, b), `${a} → ${b}`).toBe(true);
      expect(linked(b, a), `${b} → ${a}`).toBe(true);
    }
  });

  it("never links Qatar to Finnair or Iberia directly", () => {
    for (const other of ["finnair", "iberia"] as ProgramKey[]) {
      expect(linked("qatar_avios", other), `qatar → ${other}`).toBe(false);
      expect(linked(other, "qatar_avios"), `${other} → qatar`).toBe(false);
    }
  });

  it("sends Infinia points to Qatar through Finnair and then British Airways, still 1:1", () => {
    const infinia = TRANSFER_SPECS.hdfc_infinia;
    expect(programs("hdfc_infinia", "qatar_avios")).toEqual(["finnair", "ba_avios", "qatar_avios"]);
    expect(convertAlong(10_000, pathsTo(infinia, "qatar_avios")[0], infinia)).toBe(10_000);
    expect(betterIndirect(infinia, "qatar_avios")?.hops).toHaveLength(3);
  });

  it("still takes the short way when there is one", () => {
    expect(programs("hdfc_infinia", "ba_avios")).toEqual(["finnair", "ba_avios"]);
    expect(programs("hdfc_infinia", "iberia")).toEqual(["finnair", "iberia"]);
    expect(programs("hsbc_travelone", "qatar_avios")).toEqual(["qatar_avios"]);
  });

  it("only ever moves between programmes that really link, on every card and target", () => {
    for (const spec of Object.values(TRANSFER_SPECS)) {
      for (const p of [...twoStepOptions(spec), ...(["qatar_avios", "ba_avios", "iberia", "finnair"] as ProgramKey[]).flatMap((t) => pathsTo(spec, t))]) {
        const names = p.hops.map((h) => h.program);
        expect(new Set(names).size, names.join(" → ")).toBe(names.length);
        for (let i = 1; i < names.length; i++) expect(linked(names[i - 1], names[i]), `${names[i - 1]} → ${names[i]}`).toBe(true);
      }
    }
  });

  it("only chains a second step inside Avios: Marriott points never pass through one airline to a different currency", () => {
    const avios = new Set<ProgramKey>(["qatar_avios", "ba_avios", "iberia", "finnair"]);
    for (const spec of Object.values(TRANSFER_SPECS)) for (const p of twoStepOptions(spec)) {
      if (p.hops.length < 3) continue;
      expect(avios.has(p.hops[1].program) && avios.has(p.hops[2].program), p.hops.map((h) => h.program).join(" → ")).toBe(true);
    }
  });

  it("tells KP the real chain in the Infinia rules", () => {
    const text = TRANSFER_SPECS.hdfc_infinia.rules.join(" ");
    expect(text).toMatch(/Finnair.*British Airways.*Qatar/);
    expect(text).not.toMatch(/move on to Qatar or BA/);
  });
});
