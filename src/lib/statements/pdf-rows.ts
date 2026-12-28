// Opens a locked statement PDF and reads its text as rows of cells. Used by the
// unlock script (scripts/statements-unlock.ts) and the "Unlock and update"
// button. The password is only ever an argument here: never logged or kept.

import { getDocumentProxy } from "unpdf";

export type Cell = { x: number; s: string };
export type Line = { y: number; cells: Cell[] };
export type Pdf = Awaited<ReturnType<typeof getDocumentProxy>>;

/** Returns null only for a wrong password, so other failures stay visible. */
export async function openPdf(bytes: Uint8Array, password: string): Promise<Pdf | null> {
  try {
    return await getDocumentProxy(new Uint8Array(bytes), { password, verbosity: 0 } as Parameters<typeof getDocumentProxy>[1]);
  } catch (e) {
    if ((e as Error).name === "PasswordException") return null;
    throw e;
  }
}

export async function extractLines(pdf: Pdf): Promise<Line[][]> {
  const pages: Line[][] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const content = await page.getTextContent();
    const lines: Line[] = [];
    for (const item of content.items as { str?: string; transform?: number[] }[]) {
      if (!item.str?.trim() || !item.transform) continue;
      const x = Math.round(item.transform[4] * 10) / 10;
      const y = Math.round(item.transform[5] * 10) / 10;
      const line = lines.find((l) => Math.abs(l.y - y) <= 2);
      if (line) line.cells.push({ x, s: item.str });
      else lines.push({ y, cells: [{ x, s: item.str }] });
    }
    lines.sort((a, b) => b.y - a.y);
    for (const l of lines) l.cells.sort((a, b) => a.x - b.x);
    pages.push(lines);
  }
  return pages;
}

/** The shape src/lib/balances/statement-points.ts reads. */
export const asRows = (pages: Line[][]): string[] => pages.flat().map((l) => l.cells.map((c) => c.s).join(" | "));
