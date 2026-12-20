// The question-and-answer flow of scripts/statements-unlock.ts, kept apart from the
// terminal and the PDF library so it can be tested. It asks for one cardholder's
// name letters and date of birth, tries those on every statement, and only then
// asks for anything else: another cardholder, card digits, or a typed password,
// and only while something is still locked. Nothing typed is shown or stored.
import { isValidDob, passwordCandidatesForPeople, type Person } from "./passwords";

export type UnlockFlowOptions<E extends { family: string }> = {
  pending: E[];
  /** Asks one hidden question and returns what was typed. */
  ask: (prompt: string) => Promise<string>;
  /** Tries the passwords on one statement; true once it is dealt with (opened, or failed for another reason). */
  tryOpen: (e: E, passwords: string[]) => Promise<boolean>;
  say: (line: string) => void;
  /** A card name for messages, e.g. "hdfc: Infinia Credit Card Statement". */
  label: (e: E) => string;
  /** Card last-4s cardIQ already knows. */
  knownLast4s: string[];
};

export type UnlockFlowResult<E> = { stillLocked: E[]; skipped: string[]; invalid: boolean };

const NAME_PROMPT = "first 4 letters of the name on the card; separate several with commas";
const DOB_PROMPT = "date of birth as DDMMYYYY, e.g. 23121976";

function parseNames(typed: string): string[] | null {
  const names = typed.split(",").map((s) => s.trim()).filter(Boolean);
  return names.length && names.every((s) => /^[a-zA-Z]{4}$/.test(s)) ? names : null;
}

function groupByLabel<E>(entries: E[], label: (e: E) => string): Map<string, E[]> {
  const groups = new Map<string, E[]>();
  for (const e of entries) groups.set(label(e), [...(groups.get(label(e)) ?? []), e]);
  return groups;
}

export async function unlockFlow<E extends { family: string }>(o: UnlockFlowOptions<E>): Promise<UnlockFlowResult<E>> {
  const people: Person[] = [];
  let last4s = [...new Set(o.knownLast4s)];
  let last6s: string[] = [];
  const retry = async (entries: E[], who: Person[]): Promise<E[]> => {
    const left: E[] = [];
    for (const e of entries) if (!(await o.tryOpen(e, passwordCandidatesForPeople(e.family, who, last4s, last6s)))) left.push(e);
    return left;
  };
  const listLocked = (left: E[]) => {
    o.say(`\nStill locked (${left.length}):`);
    for (const [label, es] of groupByLabel(left, o.label)) o.say(`  ${label} (${es.length} file${es.length === 1 ? "" : "s"})`);
  };

  // 1. One cardholder, tried on everything.
  const names = parseNames(await o.ask(`Your ${NAME_PROMPT} (hidden): `));
  const dob = names ? (await o.ask(`Your ${DOB_PROMPT} (hidden): `)).trim() : "";
  if (!names || !isValidDob(dob)) {
    o.say("Those don't look right (4 letters per name, and a real date as 8 digits). Nothing was opened; please run it again.");
    return { stillLocked: o.pending, skipped: [], invalid: true };
  }
  people.push({ names, dob });
  o.say(`Trying those on all ${o.pending.length} statement${o.pending.length === 1 ? "" : "s"}...`);
  let left = await retry(o.pending, people);
  o.say(`Opened ${o.pending.length - left.length} of ${o.pending.length} with those.`);

  // 2. Someone else's card (a spouse's add-on, say), only while something is locked.
  while (left.length) {
    listLocked(left);
    const more = (await o.ask(`Another cardholder's ${NAME_PROMPT}, or press Return to skip (hidden): `)).trim();
    if (!more) break;
    const theirNames = parseNames(more);
    const theirDob = theirNames ? (await o.ask(`Their ${DOB_PROMPT} (hidden): `)).trim() : "";
    if (!theirNames || !isValidDob(theirDob)) {
      o.say("That doesn't look right (4 letters per name, and a real date as 8 digits).");
      continue;
    }
    people.push({ names: theirNames, dob: theirDob });
    const before = left.length;
    left = await retry(left, [{ names: theirNames, dob: theirDob }]);
    o.say(before === left.length ? "  That didn't open any of them." : `  Opened ${before - left.length}.`);
  }

  // 3. Card digits, for a card cardIQ doesn't know or HSBC's last-6 format.
  if (left.length) {
    if (left.some((e) => e.family === "hsbc")) o.say("  HSBC's format: date of birth as DDMMYY, then the card's last 6 digits.");
    for (;;) {
      const typed = await o.ask("Card digits that might help, comma-separated: a card's last 4, or HSBC's last 6. Return to skip (hidden): ");
      const digits = typed.split(",").map((s) => s.replace(/\s+/g, "")).filter(Boolean);
      if (!digits.length) break;
      if (digits.some((d) => !/^(\d{4}|\d{6})$/.test(d))) {
        o.say("Card digits should be groups of 4 or 6 numbers.");
        continue;
      }
      last4s = [...new Set([...last4s, ...digits.filter((d) => d.length === 4)])];
      last6s = [...new Set([...last6s, ...digits.filter((d) => d.length === 6)])];
      const before = left.length;
      left = await retry(left, people);
      o.say(before === left.length ? "  That didn't open any of them." : `  Opened ${before - left.length}.`);
      break;
    }
  }

  // 4. Last resort: the password itself, one card at a time.
  const skipped: string[] = [];
  const stillLocked: E[] = [];
  for (const [label, entries] of groupByLabel(left, o.label)) {
    let rest = entries;
    while (rest.length) {
      o.say(`\nStill locked: ${label} (${rest.length} file${rest.length === 1 ? "" : "s"})`);
      const typed = await o.ask("Type its password, or press Return to skip (hidden): ");
      if (!typed) {
        skipped.push(`${label} (${rest.length} file${rest.length === 1 ? "" : "s"})`);
        stillLocked.push(...rest);
        break;
      }
      const next: E[] = [];
      for (const e of rest) if (!(await o.tryOpen(e, [typed]))) next.push(e);
      o.say(next.length === rest.length ? "  That didn't open any of them." : `  Opened ${rest.length - next.length}.`);
      rest = next;
    }
  }
  return { stillLocked, skipped, invalid: false };
}
