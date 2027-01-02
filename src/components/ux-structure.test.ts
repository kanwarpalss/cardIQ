import { beforeEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
const hooks = vi.hoisted(() => ({ cursor: 0, values: [] as unknown[] }));
vi.mock("react", async original => ({
  ...await original<typeof import("react")>(),
  useState(initial: unknown) {
    const i = hooks.cursor++;
    if (!(i in hooks.values)) hooks.values[i] = typeof initial === "function" ? (initial as () => unknown)() : initial;
    return [hooks.values[i], (next: unknown) => { hooks.values[i] = typeof next === "function" ? (next as (p: unknown) => unknown)(hooks.values[i]) : next; }];
  },
  useMemo: (fn: () => unknown) => fn(), useEffect: () => {}, useRef: () => ({ current: null }),
  useCallback: (fn: unknown) => fn,
}));
import ReviewTab from "./ReviewTab";
import { TABS } from "./AppNavigation";

type Node = ReactElement<Record<string, unknown>>;
function nodes(value: unknown): Node[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!value || typeof value !== "object" || !("props" in value)) return [];
  const node = value as Node;
  return [node, ...nodes(node.props.children)];
}
const label = (tree: unknown, name: string) => nodes(tree).find(n => n.props["aria-label"] === name)!;
function text(tree: unknown) { return renderToStaticMarkup(tree as ReactElement).replace(/<[^>]*>/g, " ").replace(/\s+/g, " "); }
beforeEach(() => { hooks.cursor = 0; hooks.values.length = 0; });
it("has no redundant standalone Insights or Partners destination", () => { expect(TABS).not.toContain("Insights"); expect(TABS).not.toContain("Partners"); });
function reviewOrders(count: number) {
  return Array.from({length:count},(_,i)=>({id:String(i),source:"generic",kind:"order",order_ref:null,merchant_name:`Synthetic merchant ${String(i+1).padStart(3,"0")}`,total_amount:100,order_at:"2026-11-01T12:00:00Z",items:[],match_confidence:"medium",review_status:"pending",txn:null}));
}
const review=()=>{hooks.cursor=0;return ReviewTab({});};
it.each([0,1,10,11,21])("bounds review queue rendering for %s matches", count => {
  hooks.values[2]=reviewOrders(count);hooks.values[3]=false;
  const output=text(review());
  if(count>0) expect(output).toContain("Synthetic merchant 001");
  if(count>10) {expect(output).not.toContain("Synthetic merchant 011");expect(label(review(),"Next review page")).toBeDefined();}
  if(count<=10) expect(label(review(),"Next review page")).toBeUndefined();
});
it("review final-page shrinking never shows an empty page of surviving matches", () => {
  hooks.values[2]=reviewOrders(21);hooks.values[3]=false;hooks.values[7]=3;
  expect(text(review())).toContain("Synthetic merchant 021");
  hooks.values[2]=reviewOrders(10);
  expect(text(review())).toContain("Synthetic merchant 001");
});
