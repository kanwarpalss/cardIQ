"use client";

import { createCachedResource } from "./resource-cache";

export type TransactionsAllPayload = {
  transactions: unknown[];
  orders?: unknown[];
  proposals?: unknown[];
  vouchers?: unknown[];
  cards: unknown[];
  last_sync: string | null;
};

/**
 * Spend and Trends share one history fetch and the same in-memory / IndexedDB
 * cache. Home uses a separate current-month summary.
 */
const transactionsAll = createCachedResource<TransactionsAllPayload>(
  "/api/transactions/all",
  "transactions-all"
);

/** Render whatever's cached instantly; refreshes in the background. */
export const useTransactionsAll = transactionsAll.useResource;

/**
 * Force a fresh fetch, bypassing the throttle, and update every mounted
 * consumer immediately. Callers that just changed the underlying data
 * (for example, recategorize) should call this so Spend and Trends
 * all reflect the change right away, not on their next individual mount.
 */
export const refreshTransactionsAll = transactionsAll.refresh;

export const invalidateTransactionsAll = transactionsAll.invalidate;

/**
 * Optimistically patch the cached payload in place — e.g. after a successful
 * PATCH to a single transaction's category/notes, or a merchant rename —
 * so every mounted consumer reflects the edit immediately instead of waiting
 * for the next full re-fetch. UI responsiveness only: the next refresh
 * reconciles against the real database regardless, so a patch is never the
 * source of truth. No-ops if nothing is cached yet.
 */
export const patchTransactionsAll = transactionsAll.patch;
