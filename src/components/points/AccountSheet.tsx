"use client";

// Add an airline or hotel account. Only the programme is required; anything
// else can wait for the next email or a later edit.

import { useState } from "react";
import { EMPTY_ACCOUNT, KIND_LABEL, type AccountForm, type AccountKind } from "@/lib/points/accounts";
import type { LoyaltyRow } from "@/lib/perks";
import { partnerAccounts } from "@/lib/transfer-partners/partner-holdings";
import { PROGRAMS, type ProgramKey } from "@/lib/transfer-partners/programs";
import { saveAccount } from "./saves";
import { ProgramOptions, Sheet } from "./ui";

const OTHER = "other";

export default function AccountSheet({ loyalty, family, first, onClose, onSaved, onCards }: {
  loyalty: LoyaltyRow[];
  /** Names from his family's cards and accounts. Empty = just him. */
  family: string[];
  /** Chosen already when he came from that programme's own sheet. */
  first: ProgramKey | null;
  onClose: () => void;
  onSaved: (said: string) => Promise<void>;
  onCards: () => void;
}) {
  const [program, setProgram] = useState<string>(first ?? "");
  const [f, setF] = useState<AccountForm>(EMPTY_ACCOUNT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof AccountForm) => (e: { target: { value: string } }) => { setF((old) => ({ ...old, [k]: e.target.value })); setError(null); };

  // Each person can have one of each, so only that person's own are left out.
  const heldBy = (who: string) => new Set(partnerAccounts(loyalty.filter((l) => (l.owner ?? "") === who)).keys());

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const known = program && program !== OTHER ? PROGRAMS[program as ProgramKey] : null;
    const form = known ? { ...f, program_name: known.name, program_type: known.kind } : f;
    if (program === OTHER && !f.program_name.trim()) return setError("Type the programme’s name.");
    setBusy(true);
    const failed = await saveAccount(form, null);
    setBusy(false);
    if (failed) return setError(failed);
    onClose();
    await onSaved(`${form.owner ? `${form.owner}’s ` : ""}${form.program_name.trim()} added.`);
  };

  return (
    <Sheet label="Add account" onClose={onClose}>
      <h2 className="top">Add account</h2>
      <form className="form" onSubmit={submit}>
        {family.length > 0 && <label className="f">Whose account<select value={f.owner} onChange={(e) => {
          if (heldBy(e.target.value).has(program as ProgramKey)) setProgram("");
          set("owner")(e);
        }}>
          <option value="">Yours</option>
          {family.map((n) => <option key={n} value={n}>{n}</option>)}
        </select></label>}
        <label className="f">Airline or hotel
          <select autoFocus value={program} onChange={(e) => { setProgram(e.target.value); setError(null); }}>
            <option value="">Choose one</option>
            <ProgramOptions without={heldBy(f.owner)} />
            <option value={OTHER}>Something else</option>
          </select></label>
        {program === OTHER && <div className="two">
          <label className="f">Name<input value={f.program_name} onChange={set("program_name")} /></label>
          <label className="f">Kind<select value={f.program_type} onChange={(e) => setF((old) => ({ ...old, program_type: e.target.value as AccountKind }))}>
            {(Object.keys(KIND_LABEL) as AccountKind[]).map((k) => <option key={k} value={k}>{{ airline: "Airline", hotel: "Hotel", other: "Other" }[k]}</option>)}
          </select></label>
        </div>}
        <div className="two">
          <label className="f">Balance<input inputMode="numeric" value={f.balance} onChange={set("balance")} /></label>
          <label className="f">Points expire<input type="date" value={f.points_expire_on} onChange={set("points_expire_on")} /></label>
        </div>
        <div className="two">
          <label className="f">Status<input value={f.tier} placeholder="Gold" onChange={set("tier")} /></label>
          <label className="f">Membership number<input value={f.member_id} autoComplete="off" onChange={set("member_id")} /></label>
        </div>
        {error && <p role="alert" className="alert">{error}</p>}
        <button className="btn" disabled={busy}>{busy ? "Saving…" : "Save account"}</button>
        <p className="soft sm">Only the programme is needed now. For a credit card, <button type="button" className="link" onClick={onCards}>go to Cards</button>.</p>
      </form>
    </Sheet>
  );
}
