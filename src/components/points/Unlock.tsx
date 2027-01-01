"use client";

// "Unlock and update": the password box for one card's locked statement, with
// the bank's own rule for what the password is, and the picker that follows
// when the statement's layout is one only the person can read.

import { useState } from "react";
import type { PickFigure } from "@/lib/balances/points-lines";
import { fmtDate, fmtNum } from "@/lib/format";
import { monthMissing, parseBalance, pickedBalance } from "@/lib/points/accounts";
import { cardFullName, type PointsCard } from "@/lib/points/wallet";
import { passwordHints } from "@/lib/statements/password-hints";
import { saveCardBalance } from "./saves";

type Answer = { error?: string; balance?: number; as_of?: string } & Partial<PickFigure>;

export default function Unlock({ card, onSaved, onCancel }: { card: PointsCard; onSaved: (said: string) => Promise<void>; onCancel: () => void }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pick, setPick] = useState<PickFigure | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/rewards/statement-balance", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ card_id: card.id, password }),
      });
      const body = await res.json().catch(() => null) as Answer | null;
      if (res.ok && body?.pick && body.statements?.length) {
        setPassword("");
        setPick({ pick: body.pick, base: body.base ?? null, statements: body.statements });
        return;
      }
      if (!res.ok || body?.balance == null || !body.as_of) { setError(body?.error ?? "Opening the statement took too long. Please try again."); return; }
      setPassword("");
      await onSaved(`${cardFullName(card)}: ${fmtNum(body.balance)} ${card.unit} on ${fmtDate(body.as_of)}.`);
    } catch {
      setError("Couldn’t reach cardIQ. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };
  if (pick) return <PickPoints card={card} answer={pick} onSaved={onSaved} onCancel={onCancel} />;
  return (
    <form className="unlock-form" onSubmit={submit}>
      <PasswordHint card={card} />
      <div className="unlock">
        <input type="password" autoComplete="off" autoFocus aria-label={`Password for the ${cardFullName(card)} statement`} placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} />
        <button className="btn s" disabled={busy || !password}>{busy ? "Opening…" : "Unlock"}</button>
        <button type="button" className="link" onClick={onCancel}>Cancel</button>
      </div>
      <p className={`sm ${error ? "alert" : "soft"}`} role={error ? "alert" : undefined}>{error ?? "Used once to open the statement, never saved."}</p>
    </form>
  );
}

export function PasswordHint({ card }: { card: Pick<PointsCard, "product_key" | "last4" | "owner"> }) {
  const hints = passwordHints(card);
  if (!hints.length) return null;
  return (
    <div className="pw-hint">
      {hints.map((h, i) => <p key={h.rule}>{i > 0 && <b>Or: </b>}{h.rule}. Like <code>{h.example}</code></p>)}
    </div>
  );
}

/** One statement at a time: tap the figure, or type it when it isn't listed. */
export function PickPoints({ card, answer, onSaved, onCancel }: { card: PointsCard; answer: PickFigure; onSaved: (said: string) => Promise<void>; onCancel: () => void }) {
  const [chosen, setChosen] = useState<number[]>([]);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const earned = answer.pick === "earned";
  const statement = answer.statements[Math.min(chosen.length, answer.statements.length - 1)];
  const choose = async (figure: number) => {
    setError(null);
    const all = [...chosen, figure];
    if (all.length < answer.statements.length) { setChosen(all); setTyped(""); return; }
    const total = pickedBalance(answer, all);
    if (!total.ok) { setError(total.error); return; }
    setBusy(true);
    const failed = await saveCardBalance(card, { balance: String(total.value.balance), as_of: total.value.as_of, expires_on: card.expires_on ?? "", notes: total.value.notes });
    setBusy(false);
    if (failed) { setError(failed); return; }
    await onSaved(`${cardFullName(card)}: ${earned ? "about " : ""}${fmtNum(total.value.balance)} ${card.unit} on ${fmtDate(total.value.as_of)}.`);
  };
  return (
    <form className="unlock-form" onSubmit={(e) => {
      e.preventDefault();
      // Refunds can take back more than a month earned.
      const minus = earned && /^\s*[-−]/.test(typed);
      const n = parseBalance(minus ? typed.replace(/[-−]/, "") : typed);
      if (!n.ok || n.value == null) setError("Type it as a whole number.");
      else void choose(minus ? -n.value : n.value);
    }}>
      <p><b>{earned ? "Tap the points you earned" : "Tap your points balance"}</b> in the statement to {fmtDate(statement.closed_on)}{answer.statements.length > 1 && ` (${Math.min(chosen.length + 1, answer.statements.length)} of ${answer.statements.length})`}.</p>
      {monthMissing(answer) && <p className="alert">A month in between has no statement email, so the total may be low. Check it in the bank’s app.</p>}
      {statement.lines.length > 0 ? <div className="picks">
        {statement.lines.map((l, i) => <div key={i}>
          {l.text && <span>{l.text}</span>}
          {l.figures.filter((n) => earned || n >= 0).map((n, k) => <button key={k} type="button" className="btn q s" disabled={busy} onClick={() => void choose(n)}>{fmtNum(n)}</button>)}
        </div>)}
      </div> : <p>It opened, but no line in it mentions points.</p>}
      <div className="unlock">
        <input inputMode="numeric" aria-label={earned ? "Points earned" : "Points balance"} placeholder="Not listed? Type it" value={typed} onChange={(e) => { setTyped(e.target.value); setError(null); }} />
        <button className="btn s" disabled={busy || !typed.trim()}>{busy ? "Saving…" : chosen.length + 1 < answer.statements.length ? "Next" : "Save"}</button>
        <button type="button" className="link" onClick={onCancel}>Cancel</button>
      </div>
      {error && <p className="sm alert" role="alert">{error}</p>}
    </form>
  );
}
