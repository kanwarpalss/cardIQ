"use client";

import { createCachedResource } from "./resource-cache";
import type { PurchasedVoucher, SavedVoucher } from "./voucher-wallet";

export type VouchersAllPayload = {
  vouchers: PurchasedVoucher[];
  savedVouchers?: SavedVoucher[];
  walletReady?: boolean;
  savedWalletReady?: boolean;
  savedAvailable?: boolean;
  error?: string;
};

/**
 * Shared cache for /api/vouchers (the Gyftr voucher ledger) — same
 * stale-while-revalidate pattern as transactions-cache.ts, extended here
 * 2026-09-04 since VouchersTab had the identical problem: a full re-fetch of
 * every voucher (plus a second full re-fetch of every order, for drawdown
 * math) on every mount, no caching at all.
 */
// Redeemable codes should stay in memory for the signed-in page session.
const vouchersAll = createCachedResource<VouchersAllPayload>("/api/vouchers", "vouchers-all", { persist: false });

/** Render whatever's cached instantly; refreshes in the background. */
export const useVouchersAll = vouchersAll.useResource;

export const refreshVouchersAll = vouchersAll.refresh;
export const invalidateVouchersAll = vouchersAll.invalidate;
export const refreshVouchersAfterChange = vouchersAll.refreshAfterMutation;
export const patchVouchersAll = vouchersAll.patch;
export const voucherChangeEvent = "cardiq:vouchers-changed";
