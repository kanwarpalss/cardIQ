import { parseGyftrVouchers, type ParsedVoucher } from "../parsers/orders/gyftr";
import { parseDayMonthYear } from "../balances/loyalty-emails";
import { fromDomain, REWARD_MIME_BOUNDARY } from "./readers";
import { validDay } from "./dates";

/** iShop headings are shared by several vouchers. Each code has its own expiry. */
export function parseIshopVouchers(from: string, body: string): ParsedVoucher[] {
  if (!fromDomain(from, "ishoprewards.com") || !/SHOPPING VOUCHER\(S\) PURCHASED/i.test(body)) return [];
  const start = /E-Voucher T&Cs\s*/i.exec(body);
  const t = start ? body.slice(start.index + start[0].length) : body;
  // iShop misspells its own heading on some brands ("Blinkit E-Vouicher"), and
  // sells Amazon Pay as an "eGift Card". Missing either lost the whole email.
  const heads = [...t.matchAll(/([A-Za-z][A-Za-z &+.'-]{0,65}?)\s+(?:E-Voui?cher|e-?Gift\s+Card)\s+INR\s+([\d,]+(?:\.\d{1,2})?)/gi)];
  const out: ParsedVoucher[] = [];
  for (let h = 0; h < heads.length; h++) {
    const head = heads[h];
    const region = t.slice(head.index! + head[0].length, heads[h + 1]?.index);
    const codes = [...region.matchAll(/(?:Voucher|Gift\s+Card) Code\s*:\s*([A-Z0-9-]{6,})/gi)];
    for (let i = 0; i < codes.length; i++) {
      const code = codes[i];
      const row = region.slice(code.index! + code[0].length, codes[i + 1]?.index);
      const amount = /Denomination\s*:\s*([\d,]+(?:\.\d{1,2})?)/i.exec(row)?.[1];
      const rawDate = /Date of Expiry\s*:\s*(\d{1,2}\s+[a-z]+\s+\d{4})/i.exec(row)?.[1];
      const faceValue = amount ? Number(amount.replace(/,/g, "")) : NaN;
      const validTill = rawDate ? parseDayMonthYear(rawDate) : null;
      if (rawDate && !validTill) throw new Error("Voucher has an impossible expiry date");
      if (!(faceValue > 0 && faceValue <= 1e7) || faceValue !== Number(head[2].replace(/,/g, ""))) continue;
      out.push({ brand: head[1].split(/Click here\s*/i).at(-1)!.trim(), code: code[1], faceValue, ...(validTill ? { validTill } : {}) });
    }
  }
  return uniqueVouchers(out);
}

function uniqueVouchers(rows: ParsedVoucher[]): ParsedVoucher[] {
  const out = new Map<string, ParsedVoucher>();
  for (const v of rows) {
    if (!v.code || !v.brand || !Number.isFinite(v.faceValue) || v.faceValue <= 0 || v.faceValue > 1e7) continue;
    if (v.validTill && !validDay(v.validTill)) throw new Error("Voucher has an impossible expiry date");
    const prev = out.get(v.code);
    if (prev && (prev.brand !== v.brand || prev.faceValue !== v.faceValue || prev.validTill !== v.validTill)) {
      throw new Error("Conflicting voucher details for one issuance code");
    }
    out.set(v.code, v);
  }
  return [...out.values()];
}

export function readPurchasedVouchers(from: string, subject: string, body: string): ParsedVoucher[] {
  return uniqueVouchers(body.split(REWARD_MIME_BOUNDARY).flatMap((part) =>
    fromDomain(from, "gyftr.com") ? parseGyftrVouchers(subject, part, "") : parseIshopVouchers(from, part)));
}

/** The existing mail archive is reusable, but has no need to retain voucher PINs. */
export function redactVoucherPins(body: string): string {
  return body.replace(/\b(PIN\s*:?\s*)[A-Z0-9-]+/gi, "$1[redacted]");
}
