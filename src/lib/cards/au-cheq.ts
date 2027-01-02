import type { CardSpec } from "./types";

/**
 * Tracked for its charges and bills; its benefits were never looked up. No AU
 * purchase email has been seen, only payments and a decline, so charges come from
 * the monthly statement. The missing-charge watch reports any AU alert that names it.
 */
export const AU_CHEQ: CardSpec = {
  product_key: "au_cheq",
  display_name: "CheQ AU",
  issuer: "AU Small Finance Bank",
  network: "Visa",
  milestones_monthly: [],
  milestones_anniversary: [],
  lounge: {},
  sources: {},
  gmail: { senders: [], subject_hints: [] },
};
