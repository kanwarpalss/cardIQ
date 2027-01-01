// The lines of an opened statement that talk about points, for a bank whose
// layout cardIQ hasn't learned. The person taps the right figure, so nothing
// here decides which one is the balance. Showing a stray figure is a nuisance;
// hiding the real one is the failure, so doubtful rows are kept with their
// words. Only these few lines leave the server.

export type PointsLine = { /** The words, empty for a row of bare figures. */ text: string; figures: number[] };

/** What an opened statement says about points, for the person to tap the right
 *  figure. `base` is the saved balance that the months' points add to. */
export type PickFigure = {
  pick: "balance" | "earned";
  base: { balance: number; as_of: string } | null;
  statements: { closed_on: string; lines: PointsLine[] }[];
};

const MENTIONS = /\bpoints?\b|\brewards?\b/i;
const LETTERS = /[a-z]{3}/i;
const MONEY_SIGN = /^(?:₹|`|rs\.?|inr)$/i;
// Whole names only, so "Marriott" and "decimal" aren't months.
const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const YEAR = String.raw`(?:(?:19|20)\d{2}|\d{2})\b(?![,.]\d)`;
const DATE = [
  String.raw`\b\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}\b`,
  String.raw`\b\d{1,2}(?:st|nd|rd|th)?[\s-]*${MONTH}\b(?:[\s,'’-]*${YEAR})?`,
  String.raw`\b${MONTH}\b(?:\s*\d{1,2}(?:st|nd|rd|th)?\b(?![,.]?\d))?(?:[\s,'’-]*(?:19|20)\d{2}\b(?![,.]\d)|['’]\d{2}\b)?`,
].join("|");
const CARD_NUMBER = String.raw`(?:[\dX*]{4}[\s-]?){2,3}[\dX*]{3,4}|\bend(?:ing|s)\b(?:\s+(?:in|with))?\s*[X*\d]+`;
const NOT_FIGURES = new RegExp(`${DATE}|${CARD_NUMBER}`, "gi");
const STARTS_WITH_DATE = new RegExp(String.raw`^\s*(?:${DATE})`, "i");
/** Longer than this and a cell is small print, not a label. */
const PROSE = 70;
/** How many rows from a mention of points its figures can sit. */
const NEAR = 8;
const MOST = 30;

/** A dated row with a shop on it. A dated row of bare figures is a summary. */
const isPurchase = (row: string) => STARTS_WITH_DATE.test(row) && !MENTIONS.test(row) && LETTERS.test(row.replace(NOT_FIGURES, " "));

/** Whole numbers standing on their own. Money, rates, dates and card numbers are left out. */
function figuresIn(cell: string, aboutPoints: boolean): number[] {
  const out: number[] = [];
  const text = cell.replace(NOT_FIGURES, " ~ ");
  for (const m of text.matchAll(/(?<![\w.,/*-])(?<!(?:[₹`]|\b(?:rs|inr|rupees)\.?)\s*[-−–(]?)([-−–]|\(\s?)?(\d[\d,]*)(\.\d+)?(?![\w/*]|[.,-]\d|\s*(?:%|x\b|inr\b|rupees\b))/gi)) {
    const digits = m[2].replace(/,$/, "");
    if (!/^(?:\d{1,8}|\d{1,3}(?:,\d{2,3})*,\d{3})$/.test(digits)) continue;
    // "1,250.00" is money, unless the words beside it say it counts points.
    if (m[3] && !(aboutPoints && /^\.0{1,2}$/.test(m[3]))) continue;
    const n = Number(digits.replace(/,/g, ""));
    out.push(m[1] && n ? -n : n);
  }
  return out;
}

export function pointsLines(rows: string[]): PointsLine[] {
  const read = rows.map((row) => {
    const purchase = isPurchase(row);
    const cells = purchase ? [] : row.split("|").map((c) => c.trim()).filter((c) => c && c.length <= PROSE);
    const figures = cells.flatMap((c, i) => (i && MONEY_SIGN.test(cells[i - 1]) ? [] : figuresIn(c, MENTIONS.test(c) || (i > 0 && MENTIONS.test(cells[i - 1])))));
    // Only the words: the figures get their own buttons.
    return { text: cells.filter((c) => LETTERS.test(c)).join(" · "), mentions: !purchase && MENTIONS.test(row), figures };
  });
  const kept = new Set<number>();
  read.forEach((r, i) => {
    if (!r.figures.length || !read.slice(Math.max(0, i - NEAR), i + NEAR + 1).some((x) => x.mentions)) return;
    kept.add(i);
    // Bare figures mean nothing without the headings above them.
    for (let k = i - 1; !r.text && k >= Math.max(0, i - NEAR) && !read[k].figures.length && read[k].text; k--) {
      kept.add(k);
      if (read[k].mentions) break;
    }
  });
  // A heading such as "Reward points summary" stays with the figures that follow it.
  read.forEach((r, i) => {
    if (r.mentions && r.text && !r.figures.length && (kept.has(i + 1) || kept.has(i + 2))) kept.add(i);
  });
  return [...kept].sort((a, b) => a - b).slice(0, MOST).map((i) => ({ text: read[i].text, figures: read[i].figures }));
}
