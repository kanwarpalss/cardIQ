// Order de-duplication (V2 feature C). Pure logic, unit-tested in
// order-dedup.test.ts, called by /api/gmail/orders/sync.
//
// One purchase generates SEVERAL emails — the merchant's own order email, the
// payment gateway's confirmation ("Payment successful for <legal entity>"), and
// sometimes a shipper's note — each parsed as a separate order row. KP's rule:
//
//   Same amount + (essentially) the same timestamp  ⇒  almost certainly the
//   SAME purchase, reported through different entities.
//
// Real example: "Bath and Body Works" (merchant) and "Apparel Group" (the
// registered biller) both ₹4361 at the same minute on 12 Jul — one purchase.
//
// So we cluster orders by exact amount + a TIGHT time window and keep one
// PRIMARY per cluster (the richest — a merchant email with items beats a
// gateway confirmation), flagging the rest as duplicates for review. The window
// is deliberately tight: two DISTINCT purchases of the identical paise amount
// within a few minutes is vanishingly rare, so a tight window almost never
// merges genuinely different orders.

import { instantMillis, orderMatchRank } from "./order-match";
import { isDiningSource } from "./order-merchant";
import { ORDER_REF_SEPARATOR, type OrderSource } from "./parsers/orders/types";

export type DedupOrder = {
  id: string;
  source: OrderSource;
  itemsCount: number;
  total_amount: number | null;
  order_at: string;
  txn_id: string | null;
  /** Platform order number (BBW01000006, #120045). Same ref+merchant ⇒ same purchase. */
  order_ref?: string | null;
  /** Normalized brand key, scopes order_ref so two merchants' "#12345" never merge. */
  merchantKey?: string | null;
};

const AMOUNT_TOLERANCE = 0.75;    // same paise, allowing bank rounding
const DEFAULT_WINDOW_MIN = 5;     // "same time" — tight, to avoid false merges
const MIN_MS = 60_000;

function ms(iso: string): number {
  return new Date(iso).getTime();
}

/** Every order number on the row; an Amazon checkout can carry several. */
const refsOf = (o: DedupOrder): string[] =>
  (o.order_ref ?? "").split(ORDER_REF_SEPARATOR).map(r => r.trim().toLowerCase()).filter(Boolean);

/**
 * The primary is the richest REPORT of the purchase — item detail first, then a
 * merchant email over a gateway confirmation (orderMatchRank). A card match is
 * only a tie-break, NOT the deciding factor: per Invariant #6 a merchant's own
 * itemized email must own the purchase even when a poorer gateway sibling
 * grabbed the charge first (the sync then transfers the charge to this primary).
 */
function comparePrimary(a: DedupOrder, b: DedupOrder): number {
  if (a.itemsCount !== b.itemsCount) return b.itemsCount - a.itemsCount;
  const rank = orderMatchRank({ source: b.source, itemsCount: b.itemsCount }) -
               orderMatchRank({ source: a.source, itemsCount: a.itemsCount });
  if (rank !== 0) return rank;
  const aTxn = a.txn_id ? 1 : 0, bTxn = b.txn_id ? 1 : 0;
  if (aTxn !== bTxn) return bTxn - aTxn;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Union-find root with path compression. */
function find(parent: Map<string, string>, x: string): string {
  let root = x;
  while (parent.get(root) !== root) root = parent.get(root)!;
  let cur = x;
  while (parent.get(cur) !== root) { const next = parent.get(cur)!; parent.set(cur, root); cur = next; }
  return root;
}

/**
 * Map every duplicate order id → the id of its cluster's primary. Orders NOT in
 * the map are primaries or unique. Deterministic regardless of input order.
 *
 * Two orders are the same purchase when EITHER holds:
 *   • exact amount (±₹0.75) within a tight time window — catches cross-entity
 *     reports (merchant email + Razorpay gateway confirmation), OR
 *   • the same platform order_ref under the same merchant — catches a merchant's
 *     own status repeats (placed → packed → shipped → delivered) that span days
 *     and so fall outside the time window.
 *
 * @param windowMin how many minutes apart still counts as "the same time".
 */
export function findDuplicateOrders(
  orders: DedupOrder[],
  windowMin = DEFAULT_WINDOW_MIN
): Map<string, string> {
  const windowMs = windowMin * MIN_MS;
  const amountBearing = orders.filter((o) => o.total_amount != null && Number.isFinite(o.total_amount) && o.total_amount > 0 && instantMillis(o.order_at) != null);

  // Union-find over both signals.
  const parent = new Map<string, string>();
  for (const o of amountBearing) parent.set(o.id, o.id);
  const union = (a: string, b: string) => {
    const ra = find(parent, a), rb = find(parent, b);
    if (ra === rb) return;
    const refs = [new Map<string, Set<string>>(), new Map<string, Set<string>>()];
    for (const o of amountBearing) {
      const root = find(parent, o.id);
      if ((root !== ra && root !== rb) || !o.merchantKey) continue;
      const side = refs[root === ra ? 0 : 1];
      for (const ref of refsOf(o)) (side.get(o.merchantKey) ?? side.set(o.merchantKey, new Set()).get(o.merchantKey)!).add(ref);
    }
    for (const [merchant, mine] of refs[0]) {
      const theirs = refs[1].get(merchant);
      if (theirs && ![...mine].some(ref => theirs.has(ref))) return;
    }
    if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb); // lower id = stable root
  };

  // Signal 1: exact amount within the tight time window.
  const byTime = [...amountBearing].sort((a, b) => ms(a.order_at) - ms(b.order_at) || a.id.localeCompare(b.id));
  for (let i = 0; i < byTime.length; i++) {
    for (let j = i + 1; j < byTime.length; j++) {
      if (ms(byTime[j].order_at) - ms(byTime[i].order_at) > windowMs) break;
      if (Math.abs(byTime[j].total_amount! - byTime[i].total_amount!) <= AMOUNT_TOLERANCE) {
        const a = byTime[i], b = byTime[j];
        // A dining platform groups many restaurants. Two receipts can have
        // the same amount and timestamp; only a shared reference proves a repeat.
        if (isDiningSource(a.source) || isDiningSource(b.source)) continue;
        // Two different order numbers from the same merchant are affirmative
        // evidence of distinct purchases, even when price and timing agree.
        const ra = refsOf(a), rb = refsOf(b);
        if (a.merchantKey && a.merchantKey === b.merchantKey && ra.length && rb.length && !ra.some(ref => rb.includes(ref))) continue;
        union(byTime[i].id, byTime[j].id);
      }
    }
  }

  // Signal 2: same order_ref under the same merchant (any time gap).
  const byRef = new Map<string, string[]>();
  for (const o of amountBearing) {
    const brand = (o.merchantKey ?? "").trim().toLowerCase();
    const mk = brand && isDiningSource(o.source) ? `${o.source}:${brand}` : brand;
    for (const ref of refsOf(o)) {
      if (ref.length < 3 || !mk) continue; // need both to be a trustworthy key
      const key = JSON.stringify([mk, ref]);
      (byRef.get(key) ?? byRef.set(key, []).get(key)!).push(o.id);
    }
  }
  for (const ids of byRef.values()) {
    for (let i = 1; i < ids.length; i++) union(ids[0], ids[i]);
  }

  // Group by root, then pick the richest primary per cluster.
  const clusters = new Map<string, DedupOrder[]>();
  for (const o of amountBearing) {
    const root = find(parent, o.id);
    (clusters.get(root) ?? clusters.set(root, []).get(root)!).push(o);
  }

  const dupOf = new Map<string, string>();
  for (const cluster of clusters.values()) {
    if (cluster.length < 2) continue;
    const primary = [...cluster].sort(comparePrimary)[0];
    for (const o of cluster) if (o.id !== primary.id) dupOf.set(o.id, primary.id);
  }
  return dupOf;
}

// ── Dedup RESOLUTION planner ────────────────────────────────────────────────
// Turns clusters into the exact DB mutations both the sync route and the heal
// script apply — one source of truth for the money-attribution rules (ARCH-04).

/** An order row with the review state the planner needs. */
export type DedupRow = DedupOrder & {
  review_status: string;
  match_confidence: string | null;
  duplicate_of: string | null;
};

/** A mutation the caller must apply. */
export type DedupAction =
  // Move a duplicate sibling's card charge onto the (richer) primary.
  | { kind: "transfer"; primaryId: string; fromId: string; txnId: string; matchConfidence: string | null; reviewStatus: string }
  // Clear a stale duplicate_of on a row that is now a primary.
  | { kind: "unflag"; id: string }
  // Flag a row as a duplicate of its primary; releaseTxn strips a transferred charge.
  | { kind: "flag"; id: string; primaryId: string; releaseTxn: boolean };

/**
 * Plan the corrections for a set of orders. Deterministic and idempotent —
 * re-running after applying yields no further actions. Encodes Invariant #6:
 * the richest report owns the purchase, and a payment-gateway sibling that
 * grabbed the charge first is demoted and its charge transferred.
 */
export function planDedup(rows: DedupRow[]): DedupAction[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const dupOf = findDuplicateOrders(rows);
  const dupsByPrimary = new Map<string, string[]>();
  for (const [dupId, primaryId] of dupOf) {
    (dupsByPrimary.get(primaryId) ?? dupsByPrimary.set(primaryId, []).get(primaryId)!).push(dupId);
  }

  const actions: DedupAction[] = [];
  for (const [primaryId, dupIds] of dupsByPrimary) {
    const primary = byId.get(primaryId);
    if (!primary || primary.review_status === "rejected") continue;
    const primaryItems = primary.itemsCount;

    let transferFrom: DedupRow | undefined;
    if (!primary.txn_id) {
      for (const d of dupIds) {
        const dr = byId.get(d);
        if (dr?.txn_id) { transferFrom = dr; break; }
      }
    }
    if (transferFrom) {
      actions.push({
        kind: "transfer", primaryId, fromId: transferFrom.id, txnId: transferFrom.txn_id!,
        matchConfidence: transferFrom.match_confidence, reviewStatus: transferFrom.review_status,
      });
    } else if (primary.duplicate_of) {
      actions.push({ kind: "unflag", id: primaryId });
    }

    for (const d of dupIds) {
      const dr = byId.get(d);
      if (!dr || dr.review_status === "rejected") continue;
      // One purchase has one charge: once the primary has its own, a repeat mail
      // holding another is keeping it from the purchase it belongs to.
      const releaseTxn = transferFrom?.id === dr.id || !!(dr.txn_id && primary.txn_id && dr.txn_id !== primary.txn_id);
      // Protect a human/auto confirm — except a gateway charge handed to a richer
      // merchant primary (the cross-run inversion we must correct).
      const isGatewayDemotion = dr.source === "razorpay" && primaryItems > 0;
      if (dr.review_status === "confirmed" && !isGatewayDemotion && !releaseTxn) continue;
      if (dr.duplicate_of === primaryId && !releaseTxn) continue;
      actions.push({ kind: "flag", id: dr.id, primaryId, releaseTxn });
    }
  }
  return actions;
}
