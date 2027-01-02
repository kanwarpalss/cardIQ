"use client";

import type { ReactNode } from "react";
import { hideAlerts, useHiddenAlerts } from "@/lib/hidden-alerts";

/** The one Hide button: whatever it names stays away until the next sign-in. */
export function HideButton({ ids, what, label = "Hide" }: { ids: string[]; /** What it hides, for screen readers. */ what: string; label?: string }) {
  return <button type="button" className="hide-alert" aria-label={`${label}: ${what}`} title="Hidden until you next sign in" onClick={() => hideAlerts(...ids)}>{label}</button>;
}

/**
 * A standing alert with its Hide button. `id` names the kind of trouble, not its exact words.
 * Where the alert stands in for content, give `quiet`: one plain line that stays after hiding,
 * so an empty space is never mistaken for "nothing here".
 */
export function Alert({ id, what, className, quiet, children }: { id: string; what: string; className?: string; quiet?: ReactNode; children: ReactNode }) {
  if (useHiddenAlerts().has(id)) return quiet ? <p className="alert-quiet">{quiet}</p> : null;
  return <div role="alert" className={className}>{children} <HideButton ids={[id]} what={what} /></div>;
}
