import type { MailSource } from "./mail-source";

export type SyncPassOptions = {
  lookbackDays?: number;
  incrementalOnly?: boolean;
  /** The two-pass worker supplies one connection and owns its lifetime. */
  mailSource?: MailSource;
  onFinished?: () => Promise<void>;
};
