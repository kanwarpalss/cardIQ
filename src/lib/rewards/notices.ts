import { expiryDays, validDay } from "./dates";
import { fromDomain } from "./readers";
import type { RewardAlert, RewardSource } from "./types";

/** Programme activity can be authoritative without containing a total balance. */
export const DISCOVERY_SENDERS = [
  { key: "indigo", domain: "indigobluchipalerts.goindigo.in", name: "IndiGo BluChip" },
  { key: "xplr_pass", domain: "thenorthface.com", name: "The North Face XPLR Pass" },
] as const;

export function readRewardNotice(from: string, subject: string, body: string, source: RewardSource, now: Date): RewardAlert | null {
  if (fromDomain(from, "thenorthface.com")) {
    const m = /(?:use your|your)\s+\$([\d,]+(?:\.\d{1,2})?)\s+reward\.?\s*Expires\s+(\d{2})\.(\d{2})\.(\d{4})/i.exec(body);
    if (m) {
      const on = `${m[4]}-${m[2]}-${m[3]}`, value = Number(m[1].replace(/,/g, ""));
      if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(m[1]) || !validDay(on) || !(value > 0 && value <= 10000)) throw new Error("Unreadable North Face reward expiry/value");
      return { id: `notice:${source.id}`, severity: (expiryDays(on, now) ?? Infinity) <= 7 ? "urgent" : "warning",
        title: `The North Face XPLR Pass: US$${value} reward expires ${on}`, on,
        detail: `Reward reminder dated ${source.at.slice(0, 10)}. Specific use-by deadline: 23:59 Eastern Time on ${on}. Actual unused amount is unknown; later general programme changes do not clear this personal deadline.`,
        url: source.url, source_at: source.at };
    }
  }
  if (fromDomain(from, "indigobluchipalerts.goindigo.in") && /BluChips Earned/i.test(subject) && /have been credited/i.test(body)) {
    return { id: `notice:${source.id}`, severity: "warning", title: "IndiGo BluChip: activity recorded; total balance unknown",
      detail: `Credit notice received ${source.at.slice(0, 10)}. It does not state the total account balance; no balance or personal expiry has been guessed.`, url: source.url, source_at: source.at };
  }
  return null;
}
