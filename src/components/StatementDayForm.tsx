"use client";

import { useState } from "react";
import { isStatementDay } from "@/lib/statement-periods";

const ordinal = (n: number) =>
  `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;

/** Shown only for a card that no statement email names. */
export default function StatementDayForm({ day, suggestedDay, onSave }: {
  day: number | null;
  suggestedDay: number | null;
  /** Resolves once saved, or with a message if it couldn't be. */
  onSave: (day: number) => Promise<string | null>;
}) {
  const [draft, setDraft] = useState(String(day ?? suggestedDay ?? ""));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <form className="space-y-2" onSubmit={async event => {
      event.preventDefault();
      const value = Number(draft);
      if (!isStatementDay(value)) { setError("Enter a day from 1 to 31."); return; }
      setBusy(true); setError(null);
      setError(await onSave(value));
      setBusy(false);
    }}>
      <p className="text-sm text-mist/85">
        {day === null
          ? <>No statement email names this card. {suggestedDay
            ? `The bank's notices point to the ${ordinal(suggestedDay)}. Is that right?`
            : "Which day of the month does it close?"}</>
          : "Change the day this card's statement closes."}
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="w-28 text-xs text-mist/70">Closing day
          <input required min="1" max="31" step="1" type="number" inputMode="numeric" value={draft}
            onChange={event => setDraft(event.target.value)}
            className="mt-1 min-h-11 w-full rounded-lg border border-rim bg-ink px-3 py-2 text-sm text-mist outline-none focus:border-gold/50" />
        </label>
        <button type="submit" disabled={busy} className="min-h-11 rounded-lg bg-gold px-4 text-sm font-medium text-ink disabled:opacity-50">
          {busy ? "Saving…" : day === null && suggestedDay && draft === String(suggestedDay) ? `Yes, the ${ordinal(suggestedDay)}` : "Save day"}
        </button>
      </div>
      {error && <p role="alert" className="text-xs text-ruby">{error}</p>}
    </form>
  );
}
