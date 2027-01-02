// Personal values the app needs but this public repo must not show: which old
// card endings belong to one account, and whose mail the import scripts read.
// They are locked with ENCRYPTION_KEY, the key that already protects saved API
// keys. To change them: npx tsx scripts/lock-private-details.ts <details.json>,
// then paste the line it prints below. Never commit the JSON file.
//
// Everywhere else in this repo, card endings, amounts, names and order numbers
// are made up.
import { decrypt } from "./crypto";

export type PrivateDetails = {
  /** Last-four digits of one account across replacement cards, oldest first. */
  reissued: { citi: string[]; hdfcInfinia: string[]; hdfcSwiggy: string[] };
  /** Card to assume when a bank's statement doesn't print one. */
  statementDefaults: { citi: string; idfc: string };
  /** Mailboxes statements may be hand-forwarded from. */
  forwarders: string[];
  /** The one-off HSBC history import. */
  hsbc: { premier: string; travelOne: string; dumpSender: string };
};

const LOCKED = "9dff5af874bd1b56c5950827c3204cbeb08b09438cc5131c990e694d8aea25ed491b319ed5fbe17499420e5523b48748f02f3ab08d39a4d4718969352e2d2312d6e0f6a8f2d60aa7689d6c5e3f2424909db084f09e19cd565a0e1e5c9e59e12b228e9146cb9b753fc7904041c3235f45a4ce4c886b98856d61e4dc6ea3ad2a19eae26b93bb07d474bf90e32a2e5b23198887c6e85b71b1e3ff8ed14a791fe47a3a64c97ce97f3b7b64046bb8e92bc4a02224eaa63a4f35c266138f5d7a1f6cdc565bdfabd7a519c99e92ea9c5598234eb85d8fa3eafaddea1bb9ee812326a68058335fac434b9b37871cb5818ba5e417749f39065827655617acb8ee173dd3a426304add81d7aa10cc39af42d95f2af1df70c5915f505c628af57cafbd50cf1d45a1710b3d54a1b75856cfa2faf9ec152d024a1d1f33d115eea8b770ae0b207fc32d5d0fd74ae0942cd706";

let opened: PrivateDetails | null = null;

export function privateDetails(): PrivateDetails {
  if (opened) return opened;
  try {
    opened = JSON.parse(decrypt(LOCKED)) as PrivateDetails;
  } catch (error) {
    // Guessing would split one card's spending into several, so stop instead.
    throw new Error("Couldn't unlock cardIQ's private details. Check ENCRYPTION_KEY.", { cause: error });
  }
  return opened;
}

/** Citi's chain first, HDFC Infinia's second, HDFC Swiggy's third (its statements print a newer number than its alerts). */
export function reissuedCards(): readonly (readonly string[])[] {
  const { citi, hdfcInfinia, hdfcSwiggy } = privateDetails().reissued;
  return [citi, hdfcInfinia, hdfcSwiggy];
}
