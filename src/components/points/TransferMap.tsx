"use client";

// Transfer map: his cards on the left, every airline and hotel they reach on
// the right, grouped by alliance. Picking a card shows where it goes; picking
// a partner shows which cards go there.

import { useEffect, useMemo, useRef, useState } from "react";
import { fmtDate, fmtNum } from "@/lib/format";
import { chainRatio, listOf, progGroup, progName, type Group } from "@/lib/points/labels";
import { isText, useRemembered } from "@/lib/points/remembered";
import { bestWay, keeps, reachOf, type MapCard } from "@/lib/points/wallet";
import type { TransferSpec } from "@/lib/transfer-partners/cards";
import type { Path } from "@/lib/transfer-partners/math";
import { PROGRAM_GROUPS, PROGRAMS, type ProgramKey } from "@/lib/transfer-partners/programs";
import { CardArt, Chevron, Mark, ProgramOptions, Seg } from "./ui";

const ratioOf = (way: Path) => chainRatio(way.hops).text;

export default function TransferMap({ cards, rateChange, partner, onPartner, onOpen, onAddCard }: {
  cards: MapCard[];
  /** The new Axis rates are announced but haven't started. */
  rateChange: boolean;
  partner: ProgramKey | null;
  onPartner: (program: ProgramKey | null) => void;
  /** Opens a partner's sheet. */
  onOpen: (program: ProgramKey) => void;
  onAddCard: () => void;
}) {
  const [savedCard, setCard] = useRemembered("map-card", "", isText);
  const [when, setWhen] = useState<"now" | "later">("now");
  const [openGroup, setOpenGroup] = useState<Group | null>("star");
  const card = cards.find((c) => c.product_key === savedCard) ?? cards[0];
  const later = rateChange && when === "later";
  const specOf = (c: MapCard): TransferSpec => (later ? c.later : c.now);

  if (!card) {
    return (
      <section className="panel empty">
        <h2>No cards with points yet</h2>
        <p className="soft">Add a card to see which airlines and hotels its points reach.</p>
        <button type="button" className="btn" onClick={onAddCard}>Add a card</button>
      </section>
    );
  }

  const spec = specOf(card);
  const { reached, missed } = reachOf(spec);
  const full = reached.filter((r) => keeps(r.way) >= 1).length;
  const into = new Map(partner ? cards.flatMap((c) => {
    const way = bestWay(specOf(c), partner);
    return way ? [[c.product_key, way] as const] : [];
  }) : []);
  const ratios = [...new Map(reached.map((r) => [ratioOf(r.way), keeps(r.way)])).entries()]
    .sort((a, b) => b[1] - a[1]).slice(0, 3)
    .map(([ratio]) => {
      const [from, to] = ratio.split(":").map(Number);
      return from === to ? "1:1 keeps full value" : `${ratio} turns every ${fmtNum(from)} points into ${fmtNum(to)}`;
    });

  return <>
    <div className="tools flush">
      <p className="lead">{partner
        ? <><b>{into.size ? `${into.size} of your ${cards.length} cards` : "None of your cards"}</b> {into.size === 1 ? "reaches" : "reach"} {progName(partner)} <button type="button" className="link sm" onClick={() => onPartner(null)}>Clear</button></>
        : <><b>{card.name}</b> reaches {reached.length} partners{full ? `, ${full} at full value` : ""}</>}</p>
      <label className="sort"><span className="sr-only">Find a partner</span>
        <select className="find" value={partner ?? ""} onChange={(e) => {
          const key = (e.target.value || null) as ProgramKey | null;
          onPartner(key);
          if (key) onOpen(key);
        }}>
          <option value="">Find a partner</option>
          <ProgramOptions />
        </select>
      </label>
      {rateChange && <Seg label="Rates" value={when} onChange={setWhen} options={[["now", "Now"], ["later", "From 1 January"]] as const} />}
    </div>

    <Lines ends={partner ? [...into.keys()].map((key) => [key, progGroup(partner)] as const)
      : PROGRAM_GROUPS.filter((g) => reached.some((r) => progGroup(r.program) === g.key)).map((g) => [card.product_key, g.key] as const)}>
      <div className="mapcards">
        {cards.map((c) => {
          const way = into.get(c.product_key);
          const on = partner ? !!way : c === card;
          return (
            <button key={c.product_key} type="button" data-card={c.product_key} aria-pressed={on}
              className={`cardb ${on ? "on" : ""} ${partner && !way ? "dim" : ""}`} onClick={() => { setCard(c.product_key); onPartner(null); }}>
              <CardArt productKey={c.product_key} />
              <span><b>{c.name}</b><span className="soft sm">{c.balance == null ? "No balance yet" : `${fmtNum(c.balance)} ${c.unit}`}</span></span>
              {way && <span className="rt">{ratioOf(way)}</span>}
            </button>
          );
        })}
      </div>
      <span className="wide" />
      <div className="panel groups">
        {PROGRAM_GROUPS.map((g) => {
          const here = reached.filter((r) => progGroup(r.program) === g.key);
          const not = missed.filter((k) => progGroup(k) === g.key);
          const open = openGroup === g.key;
          const title = <><Mark group={g.key} /><h3>{g.label}</h3><span className="soft">{here.length ? `${here.length} of ${here.length + not.length}` : "None"}</span></>;
          return (
            <section key={g.key} className={`g ${open ? "op" : ""}`}>
              <header data-group={g.key}>
                <div>{title}</div>
                <button type="button" aria-expanded={open} onClick={() => setOpenGroup(open ? null : g.key)}>{title}<Chevron /></button>
              </header>
              <div className="body">
                <div className="cells">{here.map(({ program, way }) => {
                  const via = way.hops.slice(0, -1).map((h) => progName(h.program));
                  const before = later ? bestWay(card.now, program) : null;
                  const was = before && ratioOf(before) !== ratioOf(way) ? ratioOf(before) : null;
                  return (
                    <button key={program} type="button" className={`cell ${partner === program ? "on" : ""}`} title={PROGRAMS[program].name} onClick={() => { onPartner(program); onOpen(program); }}>
                      <span>{progName(program)}{(via.length > 0 || was) && <small>{[via.length ? `via ${via.join(", ")}` : "", was ? `was ${was}` : ""].filter(Boolean).join(", ")}</small>}</span>
                      <span className={keeps(way) >= 1 ? "f1" : ""}>{ratioOf(way)}</span>
                    </button>
                  );
                })}</div>
                {not.length > 0 && <p className="no">Not from {card.name}: {not.map((k, i) => (
                  <span key={k}>{i > 0 && ", "}<button type="button" onClick={() => { onPartner(k); onOpen(k); }}>{progName(k)}</button></span>
                ))}</p>}
              </div>
            </section>
          );
        })}
      </div>
    </Lines>

    <p className="note">{listOf(ratios)}. Tap any airline or hotel for all the ways in.</p>
    <Rules name={card.name} spec={spec} />
  </>;
}

/** The curves from cards to groups. They're measured from the page, so they
 *  follow any change in its layout; a phone shows the groups without them. */
function Lines({ ends, children }: { ends: (readonly [string, Group])[]; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState<{ d: string; x: number; y: number; group: Group }[]>([]);
  const wanted = useMemo(() => ends.map((e) => e.join("|")).join(), [ends]);

  useEffect(() => {
    const map = box.current;
    if (!map || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      if (window.innerWidth <= 760) return setDrawn([]);
      const at = map.getBoundingClientRect();
      const edge = map.querySelector(".groups")!.getBoundingClientRect().left - at.left;
      setDrawn(wanted.split(",").filter(Boolean).flatMap((pair) => {
        const [card, group] = pair.split("|") as [string, Group];
        const a = map.querySelector(`[data-card="${card}"]`)?.getBoundingClientRect();
        const b = map.querySelector(`[data-group="${group}"]`)?.getBoundingClientRect();
        if (!a || !b) return [];
        const x1 = a.right - at.left, y1 = a.top - at.top + a.height / 2, y2 = b.top - at.top + b.height / 2, mid = (x1 + edge) / 2;
        return [{ d: `M${x1} ${y1}C${mid} ${y1} ${mid} ${y2} ${edge} ${y2}`, x: edge, y: y2, group }];
      }));
    };
    const watch = new ResizeObserver(measure); // also reports once straight away
    watch.observe(map);
    return () => watch.disconnect();
  }, [wanted]);

  return (
    <div className="map" ref={box}>
      <svg aria-hidden="true">{drawn.map((l) => (
        <g key={l.d} style={{ color: `var(--pts-${l.group})` }}>
          <path d={l.d} fill="none" stroke="currentColor" strokeWidth="2" /><circle cx={l.x} cy={l.y} r="4.5" fill="currentColor" />
        </g>
      ))}</svg>
      {children}
    </div>
  );
}

const Rules = ({ name, spec }: { name: string; spec: TransferSpec }) => (
  <details className="panel fold">
    <summary><span>{name}: limits, fees and sources</span><span className="soft sm">Checked {fmtDate(spec.checked_on)}</span><Chevron /></summary>
    <div className="inside">
      {spec.caveat && <p>{spec.caveat}</p>}
      <ul className="dots">{spec.rules.map((r) => <li key={r}>{r}</li>)}</ul>
      <p className="soft sm">Sources: {spec.sources.map((s, i) => (
        <span key={s.url}>{i > 0 && ", "}<a className="link" href={s.url} target="_blank" rel="noopener noreferrer">{s.label}</a></span>
      ))}. Guides can be out of date, so check the ratio in your bank’s app before you move points.</p>
    </div>
  </details>
);
