"use client";

// Everything the Points screens write, in one place. Each call returns null
// when it worked, or the one line to show him when it didn't.

import type { SupabaseClient } from "@supabase/supabase-js";
import { CARD_REGISTRY } from "@/lib/cards/registry";
import type { ManualDealRow } from "@/lib/deals/manual";
import type { LoyaltyRow } from "@/lib/perks";
import { accountSave, parseBalance, type AccountForm } from "@/lib/points/accounts";
import type { PointsCard } from "@/lib/points/wallet";
import { istDay, validDay } from "@/lib/rewards/dates";
import type { PerkVoucherRow } from "@/lib/redemptions";
import { createClient } from "@/lib/supabase/client";

type Failed = string | null;
type Result = { error: { message: string; code?: string } | null };

const SIGNED_OUT = "You’ve been signed out. Sign in again, then save.";

async function write(run: (sb: SupabaseClient, uid: string) => PromiseLike<Result>, duplicate?: string): Promise<Failed> {
  try {
    const sb = createClient();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return SIGNED_OUT;
    const { error } = await run(sb, user.id);
    if (!error) return null;
    return error.code === "23505" && duplicate ? duplicate : `Couldn’t save that: ${error.message}`;
  } catch {
    return "Couldn’t reach cardIQ. Check your connection and try again.";
  }
}

export async function saveAccount(form: AccountForm, before: LoyaltyRow | null): Promise<Failed> {
  const built = accountSave(form, before, new Date());
  if (!built.ok) return built.error;
  return write((sb, uid) => (before
    ? sb.from("loyalty_accounts").update(built.value).eq("id", before.id)
    : sb.from("loyalty_accounts").insert({ ...built.value, user_id: uid })));
}

export const removeAccount = (id: string) => write((sb) => sb.from("loyalty_accounts").delete().eq("id", id));

export type BalanceForm = { balance: string; as_of: string; expires_on: string; notes: string };

/** Every saved card balance is a new dated entry, so the history stays. */
export async function saveCardBalance(card: Pick<PointsCard, "id" | "product_key">, form: BalanceForm): Promise<Failed> {
  const balance = parseBalance(form.balance);
  if (!balance.ok) return balance.error;
  if (balance.value == null) return "Type the balance as a whole number.";
  if (!validDay(form.as_of) || (form.expires_on && !validDay(form.expires_on))) return "That date isn’t a real day.";
  if (form.as_of > istDay(new Date())) return "The balance date can’t be in the future.";
  return write((sb, uid) => sb.from("reward_balances").insert({
    user_id: uid, card_id: card.id, program: CARD_REGISTRY[card.product_key]?.rewards?.program ?? "Reward points",
    balance: balance.value, as_of: form.as_of, points_expire_on: form.expires_on || null, notes: form.notes.trim() || null,
  }));
}

export const removeCardBalance = (id: string) => write((sb) => sb.from("reward_balances").delete().eq("id", id));

export const saveCertificate = (id: string | null, row: Omit<PerkVoucherRow, "id">) =>
  write((sb, uid) => (id ? sb.from("perk_vouchers").update(row).eq("id", id) : sb.from("perk_vouchers").insert({ ...row, user_id: uid })));
export const setCertificateStatus = (id: string, status: PerkVoucherRow["status"]) =>
  write((sb) => sb.from("perk_vouchers").update({ status, updated_at: new Date().toISOString() }).eq("id", id));
export const removeCertificate = (id: string) => write((sb) => sb.from("perk_vouchers").delete().eq("id", id));

export const saveDeal = (row: ManualDealRow) =>
  write((sb, uid) => sb.from("deals").insert({ ...row, user_id: uid }), "That deal is already on your list.");
export const removeDeal = (id: string) => write((sb) => sb.from("deals").delete().eq("id", id));
