"use client";

// The small pieces every Points tab is built from, so a programme, a switch or
// a list control looks and behaves the same wherever it appears.

import { useEffect, useId, useRef, useState } from "react";
import { cityFor, CITIES, placeName, type City } from "@/lib/award-prices/places";
import type { Move } from "@/lib/award-prices/plan";
import { getCardArt } from "@/lib/card-art";
import { ALL_PROGRAMS, progGroup, progName, type Group } from "@/lib/points/labels";
import type { ProgramKey } from "@/lib/transfer-partners/programs";
import { PROGRAM_GROUPS } from "@/lib/transfer-partners/programs";
import { HideButton } from "@/components/HideAlert";
import { useHiddenAlerts } from "@/lib/hidden-alerts";

// ── Marks and names ─────────────────────────────────────────────────────────

export const Arrow = () => (
  <svg viewBox="0 0 17 9" fill="none" stroke="currentColor" strokeWidth="1.5" role="img" aria-label="to"><path d="M0 4.5h15M11.5 1 15.5 4.5 11.5 8" /></svg>
);
export const Chevron = () => (
  <svg className="chev" viewBox="0 0 12 8" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m1 1.5 5 5 5-5" /></svg>
);
export const Mark = ({ group }: { group: Group }) => <i className={`k ${group}`} aria-hidden="true" />;
export const Prog = ({ program }: { program: ProgramKey }) => (
  <span className="p"><Mark group={progGroup(program)} />{progName(program)}</span>
);
export const CardArt = ({ productKey }: { productKey: string }) => (
  <i className="art" aria-hidden="true" style={{ background: getCardArt(productKey).gradient }} />
);

/** "Infinia → Finnair → British Airways". */
export function Chain({ moves, program }: { moves: Pick<Move, "source" | "hops">[]; program: ProgramKey }) {
  if (!moves.length) return <span className="path"><Prog program={program} /></span>;
  const stops = moves.length === 1 ? moves[0].hops.slice(0, -1) : [];
  return (
    <span className="path">
      <span className="p">{moves.map((m) => m.source.name).join(" + ")}</span>
      {stops.map((h) => <span className="p" key={h.program}><Arrow /><Prog program={h.program} /></span>)}
      <span className="p"><Arrow /><Prog program={program} /></span>
    </span>
  );
}

// ── Controls ────────────────────────────────────────────────────────────────

export function Seg<T extends string>({ value, options, onChange, label }: {
  value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; label: string;
}) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" className={v === value ? "on" : ""} aria-pressed={v === value} onClick={() => onChange(v)}>{text}</button>
      ))}
    </div>
  );
}

export type Style = "economy" | "luxury";
export const StyleSeg = ({ value, onChange }: { value: Style; onChange: (v: Style) => void }) => (
  <Seg label="Travel style" value={value} onChange={onChange} options={[["economy", "Economy"], ["luxury", "Luxury"]] as const} />
);

export function Stepper({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id}>
      <span className="lb" id={id}>{label}</span>
      <div className="step">
        <button type="button" aria-label={`Fewer ${label.toLowerCase()}`} disabled={value <= min} onClick={() => onChange(value - 1)}>−</button>
        <output aria-live="polite">{value}</output>
        <button type="button" aria-label={`More ${label.toLowerCase()}`} disabled={value >= max} onClick={() => onChange(value + 1)}>+</button>
      </div>
    </div>
  );
}

export function Filter({ value, options, onChange, label }: {
  value: string; options: { key: string; label: string; group?: Group }[]; onChange: (v: string) => void; label: string;
}) {
  return (
    <div className="filt" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.key} type="button" className={o.key === value ? "on" : ""} aria-pressed={o.key === value} onClick={() => onChange(o.key)}>
          {o.group && <Mark group={o.group} />}{o.label}
        </button>
      ))}
    </div>
  );
}

export function Sort<T extends string>({ value, options, onChange }: { value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) {
  return (
    <label className="sort">Sort
      <select value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </select>
    </label>
  );
}

/** Programmes in a dropdown, under their alliance. */
export function ProgramOptions({ without }: { without?: Set<ProgramKey> }) {
  return <>
    {PROGRAM_GROUPS.map((g) => {
      const keys = ALL_PROGRAMS.filter((k) => progGroup(k) === g.key && !without?.has(k));
      return keys.length ? (
        <optgroup key={g.key} label={g.label}>{keys.map((k) => <option key={k} value={k}>{progName(k)}</option>)}</optgroup>
      ) : null;
    })}
  </>;
}

const CITY_LIST = "pts-cities";
export const CityList = () => (
  <datalist id={CITY_LIST}>{CITIES.map((c) => <option key={c.key} value={c.name}>{c.country === c.name ? undefined : c.country}</option>)}</datalist>
);

/** A city box. It applies on Enter, on leaving the box or on picking from the
 *  list, never half-way through a word ("Man" is also Manchester's code). */
export function CityInput({ label, value, onCity, error, placeholder }: {
  label: string; value: string | null; onCity: (city: City) => void; error?: string | null; placeholder?: string;
}) {
  const saved = value ? placeName(value) : "";
  const [text, setText] = useState(saved);
  const [shown, setShown] = useState(saved);
  const [bad, setBad] = useState(false);
  const errorId = useId();
  // The trip changed from outside (Back, or picking another trip).
  if (shown !== saved) { setShown(saved); setText(saved); setBad(false); }

  const apply = (typed: string) => {
    if (typed.trim() === saved) { setBad(false); return; }
    if (!typed.trim() && !saved) return;
    const city = cityFor(typed);
    setBad(!city);
    if (city) { setText(city.name); onCity(city); }
  };
  const message = bad ? "Type a city or place name." : error;
  return (
    <label className="f">{label}
      <input list={CITY_LIST} autoComplete="off" value={text} placeholder={placeholder} aria-invalid={!!message} aria-describedby={message ? errorId : undefined}
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          setText(e.target.value);
          setBad(false);
          const how = (e.nativeEvent as InputEvent).inputType;
          if (e.target.value && (!how || how === "insertReplacementText")) apply(e.target.value);
        }}
        onBlur={(e) => apply(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") apply(e.currentTarget.value); }} />
      {message && <span className="bad" id={errorId} role="alert">{message}</span>}
    </label>
  );
}

// ── Panels ──────────────────────────────────────────────────────────────────

/** A side sheet on a laptop, a bottom sheet on a phone. A native dialog keeps
 *  focus inside, closes on Escape and hands focus back where it came from. */
export function Sheet({ label, onClose, children }: { label: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog ref={ref} className="pts-sheet" aria-label={label} onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <button type="button" className="x" aria-label="Close" onClick={onClose}>×</button>
      {children}
    </dialog>
  );
}

/** One plain line saying what went wrong, with the button that fixes it. Trouble that
 *  stands until it is fixed takes `hide`, the name it is hidden under until the next sign-in. */
export function Warn({ children, action, onAction, busy, hide }: { children: React.ReactNode; action?: string; onAction?: () => void; busy?: boolean; hide?: string }) {
  const hidden = useHiddenAlerts();
  if (hide && hidden.has(hide)) return null;
  return (
    <div className="warn" role="alert"><span>{children}</span>
      {action && <button type="button" className="link" onClick={onAction} disabled={busy}>{action}</button>}
      {hide && <HideButton ids={[hide]} what="this alert" />}
    </div>
  );
}

export function Toast({ text, onDone }: { text: string; onDone: () => void }) {
  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; }, [onDone]);
  useEffect(() => {
    const t = window.setTimeout(() => done.current(), 6000);
    return () => window.clearTimeout(t);
  }, [text]);
  return <div className="pts-toast" role="status">{text}</div>;
}

/** Shows the first few rows of a long list, and the rest on request. */
export function useMore<T>(rows: T[], first: number, resetOn: string): { shown: T[]; hidden: number; showAll: () => void } {
  const [openFor, setOpenFor] = useState<string | null>(null);
  const open = openFor === resetOn || rows.length <= first + 2;
  return { shown: open ? rows : rows.slice(0, first), hidden: open ? 0 : rows.length - first, showAll: () => setOpenFor(resetOn) };
}
