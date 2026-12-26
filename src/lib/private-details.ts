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
  reissued: { citi: string[]; hdfcInfinia: string[] };
  /** Card to assume when a bank's statement doesn't print one. */
  statementDefaults: { citi: string; idfc: string };
  /** Mailboxes statements may be hand-forwarded from. */
  forwarders: string[];
  /** The one-off HSBC history import. */
  hsbc: { premier: string; travelOne: string; dumpSender: string };
};

const LOCKED = "adbed36d2e7d019c72951291e97382fc62f67ca973c4098b957f011d1079bb40cb1ada8faf47f98749ab210e8da740c41dc4aae6ab84c5988c032d91ae0ac74e5854eddd5432579801e436727b1239af2d5a6338ac955461657dd92cd3e65a03a12add8fc121e25ed8b2bfb9832d6b663f58671190fa9991895ebb1494bc4009bff669fbcf63cf7a4c4c0ea58d6f0eb7d8f5a6b8cfd9a24a960fff6545f0b4be33994d9d6ead0ee75facc80f95fa56b5a0b5af22cf5e19a58ed45f6d7c498fe207edde0ee62f3825e38d16bb18d4c52e123cdae634db89c36ed45936f9ebe8223fe45906fb335760b64cbca12c21187e5dd1cd2538ef7a1fc67dfc76da73b6dc5b476a61edc0eecf7c9689d3af66a95dd129faaa2678541ae3d5a935660e71e2d07123809d83b9e2ce42cb213c54";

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

/** Citi's chain first, HDFC Infinia's second. */
export function reissuedCards(): readonly (readonly string[])[] {
  const { citi, hdfcInfinia } = privateDetails().reissued;
  return [citi, hdfcInfinia];
}
