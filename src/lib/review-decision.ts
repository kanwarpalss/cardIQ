import { refreshOrdersAll } from "./orders-cache";
import { refreshTransactionsAll } from "./transactions-cache";

export type ReviewDecision = "approve" | "reject";

/** Save "yes, that's it" or "not this one" for a proposed order. Review and the
 *  Spend drop-down both use this, so they can't disagree. Throws in plain English. */
export async function saveReviewDecision(id: string, action: ReviewDecision): Promise<{ ok?: boolean }> {
  const res = await fetch("/api/orders/review", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, action }) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(res.status === 409 || res.status === 404 ? "This match changed elsewhere. Refresh before deciding." : "Couldn't save your decision. The match is still here; please retry.");
  return json;
}

/** Show the decision on every open screen. A failed refresh is not a failed save. */
export const refreshAfterDecision = () => Promise.allSettled([refreshOrdersAll(), refreshTransactionsAll()]);
