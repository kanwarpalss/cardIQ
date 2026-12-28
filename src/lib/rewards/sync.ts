import type { SupabaseClient } from "@supabase/supabase-js";
import type { ImapSource, NormalizedMessage } from "../gmail/mail-source";
import type { LoyaltyRow } from "../perks";
import { CARD_REGISTRY } from "../cards/registry";
import { PROGRAMS } from "../transfer-partners/programs";
import { matchProgram } from "../transfer-partners/math";
import { normalizeBrand } from "../voucher-bridge";
import { isRepeat, withoutRepeats } from "../voucher-repeats";
import { readRewardEmail, rewardBody, REWARD_PROGRAM_SENDERS, programName, fromDomain } from "./readers";
import { readPurchasedVouchers, redactVoucherPins } from "./vouchers";
import { buildRewardAlerts, newestReadings, planLoyaltyFields, readingIsUsable, selectBalanceReadings, summarizeForAlerts, sortRewardAlerts } from "./plan";
import { refreshOfficialRules, officialCardRules, handCheckedRule } from "./rules";
import { validDay, expiryDays } from "./dates";
import type { RewardsState } from "./types";
import { cachedRewardMail } from "./mail-cache";
import { DISCOVERY_SENDERS, readRewardNotice } from "./notices";
import { reconcileOrderWorkflow } from "../order-workflow-store";

export const READER_VERSION = 2;
export type RewardCard = { id: string; last4: string; product_key: string };
export type RewardBalance = { id: string; card_id: string; balance: number; as_of: string; notes: string | null; source: string; created_at: string };
type VoucherRow = { id: string; brand: string; brand_key: string; code: string; face_value: number; valid_till: string | null; purchased_at: string; gmail_message_id: string };
const VOUCHER_COLUMNS = "id,brand,brand_key,code,face_value,valid_till,purchased_at,gmail_message_id";
type DrawOrder = { id: string; merchant_name: string; source: string; order_at: string; voucher_draws: { voucherId: string; amount: number; evidence?: string }[] };
type GrantedVoucher = { id: string; brand: string; title: string | null; expires_on: string | null; status: string };

export function selectRewardHeaders(headers: { id: string; subject: string; from: string; date: string | null }[], now = new Date()): Set<string> {
  const selected = new Set<string>();
  const perProgram = new Map<string, number>();
  for (const h of [...headers].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""))) {
    const p = [...REWARD_PROGRAM_SENDERS, ...DISCOVERY_SENDERS].find((p) => fromDomain(h.from, p.domain));
    const count = p ? perProgram.get(p.key) ?? 0 : 0;
    if (p) {
      // A balance can sit in a quiet post-stay email behind many newer promos.
      // Read every recent programme email; only old promotional history is capped.
      if (count < 8 || !h.date || Date.parse(h.date) >= now.getTime() - 90 * 86400000) selected.add(h.id);
      perProgram.set(p.key, count + 1);
    }
    if (fromDomain(h.from, "gyftr.com") || fromDomain(h.from, "ishoprewards.com") ||
        /account (?:statement|summary)|terms and conditions|program(?:me)? (?:change|update)|redeemed.*reward/i.test(h.subject) ||
        /points?|miles|voucher|certificate|loyalty|reward|BluChips/i.test(h.subject) && /expir|balance|renewal|tier|membership status|earned|waiting|ready|available/i.test(h.subject)) selected.add(h.id);
  }
  return selected;
}

export async function allRows<T>(sb: SupabaseClient, table: string, columns: string, uid: string): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from(table).select(columns).eq("user_id", uid).order("id").range(from, from + 999);
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...(data ?? []) as T[]);
    if (!data || data.length < 1000) return out;
  }
}

/** Cache bodies once. Never overwrite a pre-existing transaction link. */
export async function fetchArchived(sb: SupabaseClient, imap: ImapSource, uid: string, id: string, apply: boolean): Promise<NormalizedMessage> {
  const { data, error } = await sb.from("gmail_seen_messages")
    .select("raw_body, raw_subject, raw_from, internal_date").eq("user_id", uid).eq("gmail_message_id", id).maybeSingle();
  if (error) throw new Error(`Mail archive: ${error.message}`);
  if (data?.raw_body && !/^(undefined|null)$/i.test(data.raw_body.trim())) return {
    id, subject: data.raw_subject ?? "", from: data.raw_from ?? "", textBody: data.raw_body,
    htmlBody: "", dateHeader: null, internalDate: Number(data.internal_date), snippet: "", attachments: [],
  };
  const message = await cachedRewardMail(uid, id, () => imap.fetchMessage(id));
  if (apply) {
    const body = redactVoucherPins(rewardBody(message.textBody, message.htmlBody));
    const fields = { raw_subject: message.subject, raw_from: message.from, raw_body: body, internal_date: message.internalDate };
    let saved;
    if (data) {
      const query = sb.from("gmail_seen_messages").update(fields).eq("user_id", uid).eq("gmail_message_id", id);
      saved = data.raw_body == null ? await query.is("raw_body", null) : await query.eq("raw_body", data.raw_body);
    } else saved = await sb.from("gmail_seen_messages").upsert({ user_id: uid, gmail_message_id: id, ...fields },
      { onConflict: "user_id,gmail_message_id", ignoreDuplicates: true });
    if (saved.error) throw new Error(`Mail archive save: ${saved.error.message}`);
  }
  return message;
}

export function rewardsSearchQuery(after: Date): string {
  const afterSeconds = Math.floor(after.getTime() / 1000);
  const domains = [...REWARD_PROGRAM_SENDERS, ...DISCOVERY_SENDERS].map((s) => `from:${s.domain}`);
  const discoveryAfter = Math.max(afterSeconds, Math.floor((Date.now() - 365 * 86400000) / 1000));
  return `-in:spam -in:trash after:${afterSeconds} {${domains.join(" ")} from:gyftr.com from:ishoprewards.com {from:axis.bank.in subject:"eDGE Reward Points"} {after:${discoveryAfter} {subject:points subject:miles subject:voucher subject:certificate subject:loyalty subject:reward subject:BluChips} {subject:expire subject:expires subject:expiring subject:expiry subject:balance subject:renewal subject:earned subject:waiting subject:ready}}}`;
}

export async function saveVouchers(sb: SupabaseClient, uid: string, msg: NormalizedMessage, body: string,
  existing: VoucherRow[], apply: boolean, preview?: (row: object) => void): Promise<number> {
  const parsed = readPurchasedVouchers(msg.from, msg.subject, body);
  let added = 0;
  for (const v of parsed) {
    const old = existing.find((r) => r.gmail_message_id === msg.id && r.code === v.code);
    if (old) {
      if (Number(old.face_value) !== v.faceValue || normalizeBrand(old.brand) !== normalizeBrand(v.brand) ||
          old.valid_till && v.validTill && old.valid_till !== v.validTill) throw new Error("Stored voucher conflicts with its source; retained for review");
      if (!old.valid_till && v.validTill && apply) {
        const { error } = await sb.from("vouchers").update({ valid_till: v.validTill }).eq("user_id", uid).eq("id", old.id);
        if (error) throw new Error(`Voucher expiry save: ${error.message}`);
        old.valid_till = v.validTill;
      }
      continue;
    }
    // A resent confirmation, or a support reply quoting it, is not a new voucher.
    if (isRepeat({ code: v.code, brand_key: normalizeBrand(v.brand), face_value: v.faceValue,
      purchased_at: new Date(msg.internalDate).toISOString() }, existing)) continue;
    preview?.({ brand: v.brand, face_value: v.faceValue, expiry: v.validTill ?? "unknown", source: msg.id });
    if (apply) {
      const { data, error } = await sb.from("vouchers").upsert({ user_id: uid, gmail_message_id: msg.id,
        brand: v.brand, brand_key: normalizeBrand(v.brand), face_value: v.faceValue, code: v.code,
        valid_till: v.validTill ?? null, purchased_at: new Date(msg.internalDate).toISOString(), raw_subject: msg.subject,
      }, { onConflict: "user_id,gmail_message_id,code", ignoreDuplicates: true }).select(VOUCHER_COLUMNS);
      if (error) throw new Error(`Voucher save: ${error.message}`);
      existing.push(...(data ?? []) as VoucherRow[]);
    }
    added++;
  }
  return added;
}

export async function saveReadings(sb: SupabaseClient, uid: string, state: RewardsState, cards: RewardCard[],
  loyalty: LoyaltyRow[], rewards: RewardBalance[], apply: boolean): Promise<number> {
  let updated = 0;
  const ordered = selectBalanceReadings(state.readings);
  const seen = new Set<string>();
  for (const r of ordered) {
    const identity = `${r.program}:${r.account_tail ?? ""}`;
    if (seen.has(identity)) continue;
    seen.add(identity);
    if (r.program === "axis_edge") {
      const links = state.axis_links.filter((l) => l.account_tail === r.account_tail);
      const ids = [...new Set(links.map((l) => l.card_id))];
      if (ids.length !== 1 || !cards.some((c) => c.id === ids[0])) {
        state.coverage.push({ name: "Axis EDGE Rewards", as_of: r.as_of,
          message: `Account snapshot: ${r.balance?.toLocaleString("en-IN")} points. Its customer-to-card link is missing or ambiguous, so no card balance was overwritten.` });
        continue;
      }
      const cardId = ids[0];
      const saved = rewards.filter((x) => x.card_id === cardId).sort((a, b) => b.as_of.localeCompare(a.as_of) || b.created_at.localeCompare(a.created_at))[0];
      if (saved && (saved.as_of > r.as_of || saved.as_of === r.as_of && (saved.source !== "parsed" || Number(saved.balance) === r.balance))) continue;
      if (apply) {
        const { data, error } = await sb.from("reward_balances").insert({ user_id: uid, card_id: cardId,
          program: "EDGE Rewards", balance: r.balance, as_of: r.as_of, source: "parsed", notes: `From reward email ${r.source.id}`,
        }).select("id,card_id,balance,as_of,source,notes,created_at").single();
        if (error) throw new Error(`Card balance save: ${error.message}`);
        rewards.push(data as RewardBalance);
      }
      updated++;
      continue;
    }
    const plan = planLoyaltyFields(r, loyalty, state.readings);
    if (plan.reason?.startsWith("Multiple")) state.errors.push(`${programName(r.program)}: ${plan.reason}`);
    if (!Object.keys(plan.fields).length) continue;
    if (apply) {
      const program = PROGRAMS[r.program as keyof typeof PROGRAMS];
      if (!program) continue;
      const original = loyalty.find((l) => l.id === plan.id);
      const result = plan.id
        ? await sb.from("loyalty_accounts").update(plan.fields).eq("id", plan.id).eq("user_id", uid)
          .eq("updated_at", original!.updated_at).select("*").single()
        : await sb.from("loyalty_accounts").insert({ ...plan.fields, user_id: uid, program_name: program.name,
          program_type: program.kind === "hotel" ? "hotel" : "airline" }).select("*").single();
      if (result.error) throw new Error(`Loyalty balance save: ${result.error.message}`);
      const index = loyalty.findIndex((l) => l.id === plan.id);
      if (index >= 0) loyalty[index] = result.data as LoyaltyRow;
      else loyalty.push(result.data as LoyaltyRow);
    }
    updated++;
  }
  return updated;
}

export async function syncRewards(opts: { sb: SupabaseClient; imap: ImapSource; state: RewardsState; apply: boolean;
  now: Date; limit: number; forceRules?: boolean; preview?: (row: object) => void; log: (message: string) => void }): Promise<RewardsState> {
  const { sb, imap, state, apply, now, limit, log } = opts;
  const uid = state.user_id;
  state.errors = []; state.coverage = []; state.pending = 0;
  const [cards, loyalty, rewards, vouchers, orders, granted] = await Promise.all([
    allRows<RewardCard>(sb, "cards", "id,last4,product_key", uid),
    allRows<LoyaltyRow>(sb, "loyalty_accounts", "*", uid),
    allRows<RewardBalance>(sb, "reward_balances", "id,card_id,balance,as_of,notes,source,created_at", uid),
    allRows<VoucherRow>(sb, "vouchers", VOUCHER_COLUMNS, uid),
    allRows<DrawOrder>(sb, "orders", "id,merchant_name,source,order_at,voucher_draws", uid),
    allRows<GrantedVoucher>(sb, "perk_vouchers", "id,brand,title,expires_on,status", uid),
  ]);
  let read = 0, newVouchers = 0, updated = 0;
  let scanComplete = false;
  let programmeNotice = false;
  try {
    const start = state.last_mail_scan_at ? new Date(Date.parse(state.last_mail_scan_at) - 2 * 86400000)
      : new Date(now.getTime() - 3 * 365 * 86400000); // vouchers can remain valid longer than one year
    const headers = await imap.searchHeaders(rewardsSearchQuery(start));
    const selected = selectRewardHeaders(headers, now);
    for (const h of headers) if (!selected.has(h.id) && state.processed[h.id]?.version !== READER_VERSION) {
      state.processed[h.id] = { outcome: "skip", version: READER_VERSION, attempted_at: now.toISOString() };
    }
    const work = headers.filter((h) => state.processed[h.id]?.version !== READER_VERSION || state.processed[h.id]?.outcome === "error")
      .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || b.id.localeCompare(a.id));
    state.pending = Math.max(0, work.length - limit);
    log(`${headers.length} headers; ${work.length} new or retryable; reading up to ${limit}`);
    for (const h of work.slice(0, limit)) {
      try {
        const msg = await fetchArchived(sb, imap, uid, h.id, apply);
        const at = new Date(msg.internalDate).toISOString();
        const source = { id: h.id, title: msg.subject, at, url: `https://mail.google.com/mail/u/0/#all/${h.id}` };
        const body = rewardBody(msg.textBody, msg.htmlBody);
        const notice = readRewardNotice(msg.from, msg.subject, body, source, now);
        if (notice) state.notices = [...state.notices.filter((n) => n.id !== notice.id), notice];
        const reading = readRewardEmail(msg.from, body, source);
        if (reading && !readingIsUsable(reading, now)) throw new Error("Source has invalid or future balance evidence");
        if (reading) {
          state.readings = state.readings.filter((r) => !(r.program === reading.program && r.source.id === h.id));
          state.readings.push(reading);
        }
        const count = await saveVouchers(sb, uid, msg, body, vouchers, apply, opts.preview);
        newVouchers += count;
        if (/terms and conditions|program(?:me)? (?:change|update)/i.test(msg.subject)) programmeNotice = true;
        if (!reading && !count && /expir|terms and conditions|program(?:me)? (?:change|update)|(?:reward|voucher).*?(?:waiting|ready)|(?:points|miles|BluChips).*earned/i.test(msg.subject)) {
          if (!state.notices.some((n) => n.id === `notice:${h.id}`) && now.getTime() - msg.internalDate < 100 * 86400000) {
            state.notices.push({ id: `notice:${h.id}`, severity: "warning", title: msg.subject.slice(0, 160),
              detail: `Email dated ${at.slice(0, 10)}. Its amounts or deadlines could not be safely assigned automatically; relative dates in its subject refer to that email date.`, url: source.url, source_at: at });
          }
        }
        if (!reading && !count && /account (?:statement|summary)/i.test(msg.subject) && REWARD_PROGRAM_SENDERS.some((s) => msg.from.includes(s.domain))) {
          throw new Error("Account statement layout is unreadable; saved balance was retained");
        }
        state.processed[h.id] = { outcome: reading || count ? "read" : "skip", version: READER_VERSION, attempted_at: now.toISOString() };
        read++;
      } catch (e) {
        state.processed[h.id] = { outcome: "error", version: READER_VERSION, attempted_at: now.toISOString() };
        state.errors.push(`Email ${h.id}: ${(e as Error).message}`);
      }
    }
    scanComplete = state.pending === 0 && state.errors.length === 0;
    if (scanComplete) state.last_mail_scan_at = now.toISOString();
  } catch (e) { state.errors.push(`Mailbox: ${(e as Error).message}`); }
  try { updated = await saveReadings(sb, uid, state, cards, loyalty, rewards, apply); }
  catch (e) { state.errors.push((e as Error).message); }
  let alertOrders = orders;
  if (apply) {
    try {
      const preview = await reconcileOrderWorkflow(sb, uid, false);
      if (preview.orderWrites.length || preview.voucherWrites.length) {
        log(`Voucher ledger preview: ${preview.orderWrites.length} orders; ${preview.voucherWrites.length} funding links`);
        await reconcileOrderWorkflow(sb, uid, true, preview.fingerprint);
      }
      alertOrders = await allRows<DrawOrder>(sb, "orders", "id,merchant_name,source,order_at,voucher_draws", uid);
    } catch (e) { state.errors.push(`Voucher ledger: ${(e as Error).message}`); }
  }

  const keys = [...new Set([...loyalty.map((l) => matchProgram(l.program_name)), ...state.readings.map((r) => r.program)].filter((k): k is string => !!k))];
  for (const p of DISCOVERY_SENDERS) if (state.notices.some((n) => n.title.startsWith(p.name))) {
    keys.push(p.key);
    state.coverage.push({ name: p.name, as_of: null, message: "Programme activity/reward notice found. Total balance and unused reward amount remain unknown; see the dated source notice." });
  }
  state.rules = await refreshOfficialRules(state.rules, keys, now, opts.forceRules || programmeNotice, fetch, officialCardRules(cards.map((c) => c.product_key)));
  for (const rule of state.rules) if (rule.error) state.errors.push(`${rule.name} rules: ${rule.error}`);
  for (const l of loyalty) {
    const key = matchProgram(l.program_name);
    // These emails are his, so they say nothing about a family member's account.
    const r = l.owner ? undefined : newestReadings(state.readings.filter((r) => r.program === key && r.balance != null))[0];
    const batches = r?.batches?.filter((b) => b.amount > 0).map((b) => `${b.amount.toLocaleString("en-IN")} miles on ${b.on}`).join("; ");
    state.coverage.push({ name: l.owner ? `${l.program_name} (${l.owner})` : l.program_name, as_of: r?.as_of ?? (l.points_balance == null ? null : l.updated_at.slice(0, 10)),
      message: r ? `Programme email snapshot. ${r.expires_on ? "Explicit expiry recorded." : "Current expiry is not established by this balance alone."}${batches ? ` Stated expiry batches: ${batches}; these are portions of the balance.` : ""}`
        : l.points_balance == null ? "Balance unknown; no supported balance-bearing email was found." : "Saved balance only; no supported balance-bearing email was found." });
    const byHand = handCheckedRule(key, now);
    if (byHand?.ok) state.coverage.push({ name: `${l.program_name} rules`, as_of: null, message: byHand.message });
    else if (byHand) state.errors.push(`${l.program_name}: ${byHand.message}`);
    else if (!state.rules.some((x) => x.key === key)) state.errors.push(`${l.program_name}: official rule source is not configured`);
  }
  for (const card of cards) {
    const latest = rewards.filter((r) => r.card_id === card.id).sort((a, b) => b.as_of.localeCompare(a.as_of))[0];
    state.coverage.push({ name: `${CARD_REGISTRY[card.product_key]?.display_name ?? card.product_key} ••${card.last4}`,
      as_of: latest?.as_of ?? null, message: latest ? "Latest saved card-point snapshot; encrypted/locked statements require an unlocked source." : "No readable card-point balance source; balance remains unknown." });
  }
  const forAlert = summarizeForAlerts(withoutRepeats(vouchers), alertOrders.map((o) => ({ id: o.id, merchant: o.merchant_name || o.source,
    orderAt: o.order_at, draws: o.voucher_draws ?? [] })));
  state.alerts = buildRewardAlerts(state, loyalty, forAlert, now);
  for (const c of state.coverage.filter((c) => c.name.includes("••"))) {
    const days = c.as_of ? Math.round((now.getTime() - Date.parse(c.as_of)) / 86400000) : Infinity;
    if (days > 35) state.alerts.push({ id: `card-stale:${c.name}`, severity: "warning", title: `${c.name}: fresher balance needed`,
      detail: `Latest card-point source: ${c.as_of ?? "unknown"}. No balance was estimated from card spending.` });
  }
  state.notices = state.notices.filter((n) => !!n.source_at && now.getTime() - Date.parse(n.source_at) < 100 * 86400000);
  state.notices = state.notices.map((n) => n.on ? { ...n, severity: (expiryDays(n.on, now) ?? Infinity) <= 7 ? "urgent" as const : "warning" as const } : n);
  state.alerts.push(...state.notices);
  for (const v of granted) if (v.status === "unused" && v.expires_on) {
    const days = Math.round((Date.parse(v.expires_on) - now.getTime()) / 86400000);
    if (days <= 60 && days >= -30) state.alerts.push({ id: `certificate:${v.id}`, severity: days <= 7 ? "urgent" : "warning",
      title: `${v.brand}: ${v.title ?? "certificate"}`, on: v.expires_on, detail: `Recorded certificate expiry ${v.expires_on}; redemption status is ${v.status}.` });
  }
  state.alerts = sortRewardAlerts(state.alerts, now);
  state.finished_at = new Date().toISOString();
  if (scanComplete && !state.errors.length) state.last_success_at = state.finished_at;
  state.summary = `${read} emails checked; ${updated} balance/status updates; ${newVouchers} purchased vouchers added; ${state.alerts.length} alerts; ${state.pending} emails pending; ${state.errors.length} source/update problems`;
  // A checked date is never synthesized for an invalid source date.
  state.readings = state.readings.filter((r) => validDay(r.as_of));
  log(state.summary);
  return state;
}
