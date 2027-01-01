import type { CardSpec } from "./types";

/** Tracked for its charges and bills. Its emails don't name the product, and its benefits were never looked up. */
export const INDUSIND_CREDIT_CARD: CardSpec = {
  product_key: "indusind_credit_card",
  display_name: "IndusInd Credit Card",
  issuer: "IndusInd Bank",
  network: "Network not checked",
  milestones_monthly: [],
  milestones_anniversary: [],
  lounge: {},
  sources: {},
  // The full address: the rest of indusind.com is near-daily marketing.
  gmail: { senders: ["transactionalert@indusind.com"], subject_hints: ["transaction alert"] },
};
