import { describe, expect, it } from "vitest";
import { readRoute, START, tripName, tripOf, tripPlace, viewForLink, writeRoute, type PointsRoute } from "./trip";

const read = (query: string) => readRoute(new URLSearchParams(query));
const written = (route: PointsRoute | null, from = "") => { const p = new URLSearchParams(from); writeRoute(p, route); return p.toString(); };

describe("Points addresses", () => {
  it.each<PointsRoute>([
    START,
    { view: "plan", trip: { kind: "flight", from: "BLR", to: "SIN" }, only: null },
    { view: "plan", trip: { kind: "hotel", place: "SIN" }, only: "marriott" },
    { view: "deals", trip: { kind: "flight", from: "DEL", to: "TYO" }, only: "krisflyer" },
    { view: "map", trip: null, only: null },
    { view: "accounts", trip: { kind: "hotel", place: "ras-al-khaimah" }, only: null },
    { view: "plan", trip: { kind: "flight", from: "BLR", to: "ras-al-khaimah" }, only: null },
  ])("a reload lands where he was: %o", (route) => expect(read(written(route))).toEqual(route));

  it("keeps old bookmarks working", () => {
    expect(["rewards", "partners", "partner-transfers", "partner-accounts"].map((v) => read(`view=${v}`)?.view)).toEqual(["plan", "map", "map", "accounts"]);
  });

  it("leaves other screens' addresses alone", () => {
    for (const q of ["", "view=spend", "view=constructor", "view=toString", "fly=BLR_SIN"]) expect(read(q), q).toBeNull();
  });

  it("drops a trip or programme it can't read instead of guessing one", () => {
    for (const q of ["fly=BLR", "fly=BLR_BLR", "fly=BLR_SIN_DXB", "fly=_SIN", "fly=1_2", "fly=<b>_SIN", "stay=", "stay=42", "with=toString", "with=nobody"]) {
      expect(read(`view=points&${q}`), q).toEqual(START);
    }
  });

  it("clears its own parts, and only those, when he leaves Points", () => {
    expect(written(null, "view=points&fly=BLR_SIN&with=jal&q=tea")).toBe("view=points&q=tea");
    expect(written({ view: "map", trip: null, only: null }, "stay=SIN&q=tea")).toBe("q=tea&view=points-map");
  });
});

it("names a trip and the key its prices are saved under", () => {
  const fly = tripOf("flight", "BLR>SIN"), stay = tripOf("hotel", "SIN");
  expect([tripPlace(fly), tripName(fly)]).toEqual(["BLR>SIN", "Bengaluru to Singapore"]);
  expect([tripPlace(stay), tripName(stay)]).toEqual(["SIN", "Singapore"]);
});

it("sends links from other screens to the right tab", () => {
  expect([viewForLink("Redemptions"), viewForLink("Redemptions", "miles"), viewForLink("Redemptions", "vouchers"), viewForLink("Redemptions", "deals"), viewForLink("Partners"), viewForLink("Partners", "accounts")])
    .toEqual(["plan", "accounts", "accounts", "deals", "map", "accounts"]);
});
