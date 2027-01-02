"use client";

import { gmailRefreshRequested } from "./auto-sync";

/** False only during rollout or for an account without the Mini worker. */
export async function queueBrowserRefresh(): Promise<boolean> {
  const response = await fetch("/api/gmail/refresh", { method: "POST" });
  if (response.status === 404) return false;
  if (!response.ok) throw new Error("Could not queue Gmail refresh. Please retry.");
  window.dispatchEvent(new Event(gmailRefreshRequested));
  return true;
}
