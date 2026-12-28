import { parseRupees } from "@/lib/format";
import { istDay, validDay } from "@/lib/rewards/dates";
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
  evidence: UsageEvidence | null;
  source: { kind: "purchased"; row: PurchasedVoucher } | { kind: "saved"; row: SavedVoucher };
};

const paise = (n: number) => Math.round(n * 100);
type UsageEvidence = {
  state: RecordedUse;
  supported: number;
  split: number;
  matched: number;
  total: number;
};

function usageEvidence(faceValue: number, spends: Pick<LedgerSpend, "amount" | "evidence">[]): UsageEvidence {
  let recorded = 0;
  let supported = 0;
  let split = 0;
  let matched = 0;
  for (const spend of spends) {
    if (!Number.isFinite(spend.amount)) continue;
    const cents = paise(spend.amount);
    recorded += cents;
    if (receiptOrManualDraw(cents, spend.evidence)) supported += cents;
    if (cents > 0 && spend.evidence === "inferred_split") split += cents;
    if (cents > 0 && spend.evidence === "inferred_fifo") matched += cents;
  }
  const state = fullyDrawn(supported / 100, faceValue) ? "used"
    : fullyDrawn(recorded / 100, faceValue) ? "likely-used"
      : supported > 0 ? "some-use" : recorded > 0 ? "likely-some-use" : "unknown";
  return { state, supported: supported / 100, split: split / 100, matched: matched / 100, total: recorded / 100 };
}

export function recordedVoucherUse(faceValue: number, spends: Parameters<typeof usageEvidence>[1]): RecordedUse {
  return usageEvidence(faceValue, spends).state;
}

export function voucherWalletItems(purchases: PurchasedVoucher[], saved: SavedVoucher[], today: string): WalletItem[] {
  const past = (day: string | null) => !!day && validDay(day) && day < today;
  return [
    ...purchases.map((row): WalletItem => {
      const evidence = usageEvidence(row.face_value, row.spends);
      return {
        id: row.id, brand: row.brand, title: null, starred: !!row.wallet_starred, expired: past(row.valid_till),
        archived: false, expires: row.valid_till, added: row.purchased_at, value: row.face_value,
        notes: row.wallet_notes ?? null, marked: row.wallet_status ?? null,
        recorded: evidence.state, evidence,
        source: { kind: "purchased", row },
      };
    }),
    ...saved.map((row): WalletItem => ({
      id: row.id, brand: row.brand, title: row.title, starred: !!row.wallet_starred,
      expired: row.status === "expired" || past(row.expires_on), archived: row.status === "archived",
      expires: row.expires_on, added: row.created_at ?? row.updated_at ?? "", value: row.value_inr,
      notes: row.notes, marked: row.status === "used" || row.status === "unused" && row.wallet_reviewed ? row.status : null,
      recorded: "unknown", evidence: null, source: { kind: "saved", row },
    })),
  ];
}

export function walletItemIsUsed(item: WalletItem): boolean {
  return item.marked === null ? item.recorded === "used" : item.marked === "used";
}

export function walletItemNeedsReview(item: WalletItem): boolean {
  // Legacy draws without a known basis remain visible but don't make a case
  // for closing a voucher. Refunds also reduce the supported estimate.
  const e = item.evidence;
  return item.marked === null && !item.expired && !item.archived && item.recorded === "likely-used" &&
    e !== null && fullyDrawn(e.supported + e.split + e.matched, item.value ?? 0);
}

export const VOUCHER_REVIEW_LIMIT = 18;
export const VOUCHER_BULK_LIMIT = 100;
export const walletItemKey = (item: WalletItem) => `${item.source.kind}:${item.id}`;

export function walletReviewShortlist(items: WalletItem[], today: string): WalletItem[] {
  const deadline = new Date(`${today}T00:00:00Z`);
  deadline.setUTCDate(deadline.getUTCDate() + 7);
  const urgentUntil = deadline.toISOString().slice(0, 10);
  const urgency = (item: WalletItem) => Number(Boolean(item.expires && validDay(item.expires) && item.expires <= urgentUntil));
  const evidenceStrength = (item: WalletItem) =>
    Math.max(0, (item.evidence?.supported ?? 0) + (item.evidence?.split ?? 0)) / (item.value ?? 1);
  const eligible = new Map(items.filter(walletItemNeedsReview).map(item => [walletItemKey(item), item]));
  return [...eligible.values()].sort((a, b) => urgency(b) - urgency(a) || evidenceStrength(b) - evidenceStrength(a)
    || (b.value ?? 0) - (a.value ?? 0) || (a.expires ?? "9999").localeCompare(b.expires ?? "9999")
    || walletItemKey(a).localeCompare(walletItemKey(b))).slice(0, VOUCHER_REVIEW_LIMIT);
}

export function walletUsageReason(item: WalletItem): string | null {
  const e = item.evidence;
  if (!e || e.total <= 0) return null;
  if (item.recorded === "used") return "Receipt or manually matched payments cover the full value";
  if (item.recorded === "some-use") return "Receipt or manually matched payments cover part of the value";
  if (e.split > 0 && e.matched > 0) return "Estimated from a split payment and same-brand orders";
  if (e.split > 0) return "Estimated from a split payment";
  if (e.matched > 0) return "Estimated from same-brand orders";
  return "Older match with no source recorded";
}

export function walletItemCanSetUsage(item: WalletItem): boolean {
  // Saved certificates use status for both archival and usage. Keep rows
  // explicitly filed as expired or archived out of bulk changes.
  return item.source.kind === "purchased" || !["expired", "archived"].includes(item.source.row.status);
}

export type WalletPurchaseGroup = { key: string; brand: string; day: string | null; items: WalletItem[] };

export function groupWalletPurchases(items: WalletItem[]): WalletPurchaseGroup[] {
  const groups = new Map<string, WalletPurchaseGroup>();
  for (const item of items) {
    const time = item.added.includes("T") ? Date.parse(item.added) : NaN;
    const day = validDay(item.added) ? item.added : Number.isFinite(time) ? istDay(new Date(time)) : null;
    const brand = item.source.kind === "purchased" &&
      item.source.row.brand_key && item.source.row.brand_key !== "unknown"
      ? item.source.row.brand_key : item.brand.normalize("NFKC").trim().toLocaleLowerCase("en-IN");
    const key = item.source.kind === "purchased" && day && brand
      ? JSON.stringify([brand, day]) : walletItemKey(item);
    const group = groups.get(key);
    if (group) group.items.push(item);
    else groups.set(key, { key, brand: item.brand, day: item.source.kind === "purchased" ? day : null, items: [item] });
  }
  return [...groups.values()];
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
