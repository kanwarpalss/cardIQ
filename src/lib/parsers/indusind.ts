// IndusInd Bank credit-card transaction email parser.
//
// Confirmed format (debit, INR), transactionalert@indusind.com, June to December 2026
// (details made up):
//   Subject: "Transaction Alert - IndusInd Bank Credit Card"
//   Body:    "The transaction on your IndusInd Bank Credit Card ending 1234 for
//             INR 1,240.00 on 05-10-2026 08:15:30 pm at Eazydiner is Approved.
//             Available Limit: INR 98,760.00. ..."
//
// The same address also sends "Payment Confirmation" emails (the person paying
// their own bill) and may say "is Declined". Neither is a charge, so only the
// full sentence ending "is Approved" is read. No refund email has been seen:
// refunds come from the statement.

import type { ParsedTxn } from "./axis";

const TXN_RE =
  /transaction\s+on\s+your\s+IndusInd\s+Bank\s+Credit\s+Card\s+ending\s+(\d{4})\s+for\s+([A-Z]{3})\s+([\d,]+(?:\.\d{1,2})?)\s+on\s+(\d{2})-(\d{2})-(\d{4})\s+(\d{1,2}):(\d{2}):(\d{2})\s*([ap]m)\s+at\s+(.{1,80}?)\s+is\s+Approved\b/i;

export function parseIndusindTxn(_subject: string, body: string, snippet: string = ""): ParsedTxn | null {
  const m = TXN_RE.exec(`${body} ${snippet}`.replace(/\s+/g, " "));
  if (!m) return null;
  const [, card, code, money, dd, mm, yyyy, h, min, sec, half, merchant] = m;
  const amount = Number(money.replace(/,/g, ""));
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const hour = (Number(h) % 12) + (half.toLowerCase() === "pm" ? 12 : 0);
  const txn_at = new Date(`${yyyy}-${mm}-${dd}T${String(hour).padStart(2, "0")}:${min}:${sec}+05:30`);
  // "31-02-2026" rolls over to March in some runtimes, so compare the day back.
  const day = Number.isNaN(txn_at.getTime()) ? "" : new Date(txn_at.getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);
  if (day !== `${yyyy}-${mm}-${dd}`) return null;
  const currency = code.toUpperCase();
  return {
    card_last4: card,
    amount_inr: currency === "INR" ? amount : 0,
    ...(currency === "INR" ? {} : { currency, amount_original: amount }),
    merchant_raw: merchant.trim(),
    txn_at,
    txn_type: "debit",
  };
}
