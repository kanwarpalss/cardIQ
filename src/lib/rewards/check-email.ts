// "Check email now" in Points → My points. The Mac mini reads every programme
// email each day (sync.ts); this reads just the recent ones it hasn't got to
// yet and saves balances through the same rules. The mini's own record of what
// it has read is left alone, so it still does its full job on the same emails.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { ImapSource } from "../gmail/mail-source";
import type { LoyaltyRow } from "../perks";
import { readingIsUsable } from "./plan";
import { readRewardEmail, REWARD_PROGRAM_SENDERS, rewardBody } from "./readers";
import { allRows, READER_VERSION, saveReadings, type RewardBalance, type RewardCard } from "./sync";
import type { RewardReading, RewardsState } from "./types";

const LOOK_BACK_DAYS = 21;
const MOST = 30;
/** Stop opening emails here, so what was read still gets saved in time. */
const READ_FOR_MS = 35_000;

export const recentRewardQuery = (now: Date) =>
  `-in:spam -in:trash after:${Math.floor(now.getTime() / 1000) - LOOK_BACK_DAYS * 86400} {${REWARD_PROGRAM_SENDERS.map((s) => `from:${s.domain}`).join(" ")} {from:axis.bank.in subject:"eDGE Reward Points"}}`;

export type EmailCheck = { read: number; updated: number; unreadable: number; left: number };

export async function checkRewardEmail(sb: SupabaseClient, source: Pick<ImapSource, "searchHeaders" | "fetchMessage">, state: RewardsState, now = new Date()): Promise<EmailCheck> {
  const started = Date.now();
  const headers = await source.searchHeaders(recentRewardQuery(now));
  const waiting = headers
    .filter((h) => state.processed[h.id]?.version !== READER_VERSION || state.processed[h.id].outcome === "error")
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));

  const found: RewardReading[] = [];
  let read = 0, unreadable = 0;
  for (const h of waiting.slice(0, MOST)) {
    if (Date.now() - started > READ_FOR_MS) break;
    const msg = await source.fetchMessage(h.id);
    read++;
    try {
      const at = new Date(msg.internalDate).toISOString();
      const reading = readRewardEmail(msg.from, rewardBody(msg.textBody, msg.htmlBody),
        { id: h.id, title: msg.subject, at, url: `https://mail.google.com/mail/u/0/#all/${h.id}` });
      if (!reading) continue; // an offer or a notice: nothing to save
      if (!readingIsUsable(reading, now)) throw new Error("invalid or future balance");
      found.push(reading);
    } catch (e) {
      unreadable++;
      console.warn(`[check email] ${h.id}:`, e instanceof Error ? e.message : e);
    }
  }

  let updated = 0;
  if (found.length) {
    const uid = state.user_id;
    const [cards, loyalty, rewards] = await Promise.all([
      allRows<RewardCard>(sb, "cards", "id,last4,product_key", uid),
      allRows<LoyaltyRow>(sb, "loyalty_accounts", "*", uid),
      allRows<RewardBalance>(sb, "reward_balances", "id,card_id,balance,as_of,notes,source,created_at", uid),
    ]);
    const fresh = new Set(found.map((r) => r.source.id));
    updated = await saveReadings(sb, uid, { ...state, readings: [...state.readings.filter((r) => !fresh.has(r.source.id)), ...found], coverage: [], errors: [] },
      cards, loyalty, rewards, true);
  }
  return { read, updated, unreadable, left: waiting.length - read };
}
