import { parseRupees } from "@/lib/card-year-spend";
import { validDay } from "@/lib/rewards/dates";
import { VOUCHER_TYPE_LABELS, type PerkVoucherRow } from "@/lib/redemptions";
import { fullyDrawn, receiptOrManualDraw, type LedgerSpend } from "@/lib/voucher-ledger";

export type VoucherUse = "used" | "unused";
export type PurchasedVoucher = {
  id: string;
  brand: string;
  brand_key: string;
  code: string | null;
  face_value: number;
  purchased_at: string;
  valid_till: string | null;
  funding_source: string;
  drawn: number;
  remaining: number;
  spends: LedgerSpend[];
  funding_txn: { card_last4: string; amount_inr: number; txn_at: string } | null;
  wallet_starred?: boolean;
  wallet_status?: VoucherUse | null;
  wallet_notes?: string | null;
  source_url?: string | null;
};
export type SavedVoucher = PerkVoucherRow & { wallet_starred?: boolean; wallet_reviewed?: boolean; created_at?: string };

type RecordedUse = "used" | "likely-used" | "some-use" | "likely-some-use" | "unknown";
export type WalletItem = {
  id: string;
  brand: string;
  title: string | null;
  starred: boolean;
  expired: boolean;
  archived: boolean;
  expires: string | null;
  added: string;
  value: number | null;
  notes: string | null;
  marked: VoucherUse | null;
  recorded: RecordedUse;
  source: { kind: "purchased"; row: PurchasedVoucher } | { kind: "saved"; row: SavedVoucher };
};

const paise = (n: number) => Math.round(n * 100);

export function recordedVoucherUse(faceValue: number, spends: Pick<LedgerSpend, "amount" | "evidence">[]): RecordedUse {
  let recorded = 0;
  let supported = 0;
  for (const spend of spends) {
    if (!Number.isFinite(spend.amount)) continue;
    const cents = paise(spend.amount);
    recorded += cents;
    if (receiptOrManualDraw(cents, spend.evidence)) supported += cents;
  }
  if (fullyDrawn(supported / 100, faceValue)) return "used";
  if (fullyDrawn(recorded / 100, faceValue)) return "likely-used";
  if (supported > 0) return "some-use";
  return recorded > 0 ? "likely-some-use" : "unknown";
}

export function voucherWalletItems(purchases: PurchasedVoucher[], saved: SavedVoucher[], today: string): WalletItem[] {
  const past = (day: string | null) => !!day && validDay(day) && day < today;
  return [
    ...purchases.map((row): WalletItem => ({
      id: row.id, brand: row.brand, title: null, starred: !!row.wallet_starred, expired: past(row.valid_till),
      archived: false, expires: row.valid_till, added: row.purchased_at, value: row.face_value,
      notes: row.wallet_notes ?? null, marked: row.wallet_status ?? null,
      recorded: recordedVoucherUse(row.face_value, row.spends),
      source: { kind: "purchased", row },
    })),
    ...saved.map((row): WalletItem => ({
      id: row.id, brand: row.brand, title: row.title, starred: !!row.wallet_starred,
      expired: row.status === "expired" || past(row.expires_on), archived: row.status === "archived",
      expires: row.expires_on, added: row.created_at ?? row.updated_at ?? "", value: row.value_inr,
      notes: row.notes, marked: row.status === "used" || row.status === "unused" && row.wallet_reviewed ? row.status : null,
      recorded: "unknown", source: { kind: "saved", row },
    })),
  ];
}

export function walletItemIsUsed(item: WalletItem): boolean {
  return item.marked === null ? item.recorded === "used" : item.marked === "used";
}

export function walletItemNeedsReview(item: WalletItem): boolean {
  // Ask about likely full use. A partial draw is shown as context, since
  // "mark used" would close even the part we have no evidence for.
  return item.marked === null && item.recorded === "likely-used";
}

const asRecord = (input: unknown): Record<string, unknown> | null =>
  input && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : null;

export function optionalVoucherText(input: unknown, max: number): string | null | undefined {
  if (input === null || input === undefined) return null;
  if (typeof input !== "string" || input.trim().length > max) return undefined;
  return input.trim() || null;
}

export function parseSavedVoucher(input: unknown) {
  const form = asRecord(input);
  if (!form) return null;
  const brand = optionalVoucherText(form.brand, 120);
  const title = optionalVoucherText(form.title, 180);
  const notes = optionalVoucherText(form.notes, 500);
  const code = optionalVoucherText(form.code, 200);
  const issuer = optionalVoucherText(form.granted_by, 160);
  if (!brand || title === undefined || notes === undefined || code === undefined || issuer === undefined) return null;
  const voucherType = form.voucher_type ?? "gift_card";
  if (typeof voucherType !== "string" || !Object.hasOwn(VOUCHER_TYPE_LABELS, voucherType)) return null;
  const expiresOn = form.expires_on === "" || form.expires_on == null ? null : form.expires_on;
  if (expiresOn !== null && (typeof expiresOn !== "string" || !validDay(expiresOn) || expiresOn < "0001-01-01")) return null;
  const value = form.value_inr === "" || form.value_inr == null ? null : parseRupees(form.value_inr);
  if (value === null && form.value_inr != null && form.value_inr !== "") return null;
  const quantity = form.quantity ?? 1;
  if (typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 1 || quantity > 2147483647) return null;
  return { brand, title, notes, code, granted_by: issuer, voucher_type: voucherType, expires_on: expiresOn,
    quantity, value_inr: value === null ? null : value / 100 };
}
