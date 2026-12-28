/** Private automation audit data. Never include voucher codes, PINs or raw mail. */
export type RewardSource = { id: string; title: string; at: string; url: string };
export type ExpiryBatch = { on: string; amount: number };
export type RewardReading = {
  program: string;
  as_of: string;
  balance: number | null;
  tier?: string;
  /** Independent tier evidence date; never used as the balance's freshness date. */
  tier_as_of?: string;
  expires_on?: string;
  /** The day of a stay the email thanks him for: something that keeps points alive. */
  activity_on?: string;
  batches?: ExpiryBatch[];
  /** Explicit account identity, not a card guessed from its product. */
  account_tail?: string;
  last4?: string;
  source: RewardSource;
};
export type RuleCheck = {
  key: string; name: string; url: string;
  attempted_at: string;
  checked_at: string | null;
  hash: string | null;
  excerpt: string;
  previous_excerpt?: string;
  changed_at?: string;
  error: string | null;
};
export type RewardAlert = {
  id: string; severity: "urgent" | "warning" | "info";
  title: string; detail: string; on?: string; url?: string; source_at?: string;
};
export type RewardsState = {
  version: 1;
  user_id: string;
  started_at: string | null;
  finished_at: string | null;
  last_success_at: string | null;
  last_mail_scan_at: string | null;
  errors: string[];
  pending: number;
  processed: Record<string, { outcome: "read" | "skip" | "error"; version: number; attempted_at: string }>;
  readings: RewardReading[];
  rules: RuleCheck[];
  /** Customer-ID suffix learned from a uniquely identified unlocked statement. */
  axis_links: { account_tail: string; card_id: string }[];
  alerts: RewardAlert[];
  notices: RewardAlert[];
  coverage: { name: string; as_of: string | null; message: string }[];
  summary: string;
};
export type RewardsReport = Pick<RewardsState,
  "started_at" | "finished_at" | "last_success_at" | "errors" | "pending" | "rules" | "alerts" | "coverage" | "summary">;

export function emptyRewardsState(userId: string): RewardsState {
  return { version: 1, user_id: userId, started_at: null, finished_at: null,
    last_success_at: null, last_mail_scan_at: null, errors: [], pending: 0,
    processed: {}, readings: [], rules: [], axis_links: [], alerts: [], notices: [], coverage: [], summary: "Not checked yet" };
}
