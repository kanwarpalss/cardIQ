// Which bank's card statement an email carries, in one place: the download
// script, the "waiting" list and the daily controls check all ask here.

export type StatementEmail = { from: string | null; subject: string | null; attachments: string[] };

const CARD_SUBJECT = /credit card|card statement|statement online/i;
const FAMILIES: [string, RegExp][] = [
  ["citi", /@citicorp\.com$/],
  ["hdfc", /^emailstatements\.(cards|cc)@hdfcbank/],
  ["axis", /^cc\.statements@axis/],
  ["icici", /^credit_cards@icici/],
  ["indusind", /^creditcard\.?estatements@indusind/],
  ["idfc", /^statement@idfcfirst/],
  ["hsbc", /^creditcardstatement@mail\.hsbc/],
  ["au", /^estatements@aubank/],
  ["kotak", /^cardstatement@kotak/],
  ["bob", /^ebill@bobfinancial/],
];

const BANK: Record<string, string> = { citi: "Citi", hdfc: "HDFC", axis: "Axis", icici: "ICICI", indusind: "IndusInd", idfc: "IDFC", hsbc: "HSBC", au: "AU", kotak: "Kotak", bob: "BOB" };
export const bankName = (family: string) => BANK[family] ?? "Card";
/** The bank a saved card belongs to: "hdfc" from "hdfc_infinia". */
export const bankOf = (productKey: string) => productKey.split("_")[0];
/** One name per bank, so a month's fees always land on the same merchant ("Bank Fees" files itself). */
export const feeMerchant = (family: string) => `${bankName(family)} Bank Fees`;

/** Gmail search for any bank's statement since a day. Wider than the list above; familyOf decides. */
export function statementQuery(since: string): string {
  // Gmail's day starts in California, so ask from the day before; the caller checks the Indian day.
  const from = new Date(Date.parse(`${since}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  return `subject:statement has:attachment filename:pdf after:${from.replace(/-/g, "/")}`;
}

const bareAddress = (from: string | null) => (/[^\s<>"]+@[^\s<>"]+/.exec(from ?? "")?.[0] ?? "").toLowerCase();

/** IndusInd also mails a whole year's summary each June: the same charges a second time. */
function coversOverAMonth(subject: string): boolean {
  const m = /period (\d{1,2}-[A-Za-z]{3}-\d{2}) to (\d{1,2}-[A-Za-z]{3}-\d{2})/.exec(subject);
  if (!m) return false;
  const [from, to] = [m[1], m[2]].map((d) => Date.parse(d.replace(/^(\d{1,2})-([A-Za-z]{3})-(\d{2})$/, "$1 $2 20$3 UTC")));
  return to - from > 45 * 86400000;
}

/** The bank ("hdfc"), "forwarded" for a hand-forwarded copy, or null when it isn't a monthly card statement. */
export function familyOf(mail: StatementEmail, forwarders: readonly string[] = []): string | null {
  const from = bareAddress(mail.from);
  const subject = mail.subject ?? "";
  if (!mail.attachments.some((a) => a.toLowerCase().endsWith(".pdf"))) return null;
  if (!CARD_SUBJECT.test(subject) || /(^|\b)re:/i.test(subject) || coversOverAMonth(subject)) return null;
  if (forwarders.includes(from)) return "forwarded";
  return FAMILIES.find(([, re]) => re.test(from))?.[0] ?? null;
}

/** "HDFC ••02": enough to recognise the statement. Banks print two or four digits, in the subject or a file name. */
export function statementLabel(mail: StatementEmail): string {
  const family = familyOf(mail);
  if (!family) return "Card statement";
  const text = `${mail.subject ?? ""} ${mail.attachments.join(" ")}`;
  const digits = /ending X+(\d{2,4})\b/i.exec(text)?.[1] ?? /\b\d{4}X{6,}(\d{2,4})_/i.exec(text)?.[1] ??
    (family === "indusind" ? /_\d{2}(\d{4})_\d/.exec(text)?.[1] : undefined);
  const product = /\b(TravelOne|CheQ)\b/i.exec(text)?.[1];
  return [bankName(family), digits ? `••${digits}` : product ? product.replace(/travelone/i, "TravelOne") : ""].filter(Boolean).join(" ");
}
