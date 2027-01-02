// Opens one statement email's PDFs with a password the person just typed, and reads
// them. The password is only ever an argument here: never logged, kept or returned.

import { isStatementFile } from "../balances/statement-unlock";
import type { ReadStatement } from "./ledger";
import { parseStatement } from "./parse";
import { extractLines, openPdf } from "./pdf-rows";

/** As typed first, then all capitals, then all small: a phone keyboard changes the first letter by itself. */
export function passwordTries(typed: string): string[] {
  const t = typed.trim();
  return [...new Set([typed, t, t.toUpperCase(), t.toLowerCase()])].filter(Boolean);
}

/** Banks attach their terms, unlocked, beside the statement. */
const TERMS = /most important terms|mitc|terms/i;

export type StatementFile = { filename: string; getBytes: () => Promise<Uint8Array> };

/**
 * The statement, or "locked" if any of its PDFs stays shut. All of them have to open:
 * an unlocked extra opens with any password, which would make a wrong one look right.
 */
export async function readStatementMail(mail: Pick<ReadStatement, "gmail_id" | "family" | "subject" | "date">, files: StatementFile[], passwords: string[]): Promise<ReadStatement[] | "locked"> {
  const pdfs = files.filter((f) => f.filename.toLowerCase().endsWith(".pdf") && !TERMS.test(f.filename));
  const named = pdfs.filter((f) => isStatementFile(mail.family, f.filename));
  const wanted = named.length ? named : pdfs;
  if (!wanted.length) throw new Error("the email has no statement PDF");
  const read: ReadStatement[] = [];
  for (const file of wanted) {
    const bytes = await file.getBytes();
    let pdf = null;
    for (const password of passwords) if ((pdf = await openPdf(bytes, password))) break;
    if (!pdf) return "locked";
    const pages = await extractLines(pdf);
    await pdf.destroy();
    read.push({ ...mail, ...parseStatement({ uid: 0, ...mail, pages }) });
  }
  // A second PDF with no charges in it is a leaflet, not a quiet month.
  const withCharges = read.filter((r) => r.lines.length > 0);
  return withCharges.length ? withCharges : read.slice(0, 1);
}
