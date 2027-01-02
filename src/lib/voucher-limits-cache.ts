"use client";

import { createCachedResource } from "./resource-cache";
import type { VoucherLimitsPayload } from "./voucher-limits/load";

/** Shared by Vouchers and Home, so both always show the same room. Change the
 *  key's version whenever the payload's shape changes. */
const voucherLimits = createCachedResource<VoucherLimitsPayload>("/api/vouchers/limits", "voucher-limits:v2");

export const useVoucherLimits = voucherLimits.useResource;
export const refreshVoucherLimits = voucherLimits.refresh;
export const invalidateVoucherLimits = voucherLimits.invalidate;
