/**
 * Lock the values src/lib/private-details.ts needs, so they can sit in a public
 * repo. Prints the locked text only; paste it in as LOCKED.
 *
 * Run:  npx tsx scripts/lock-private-details.ts <details.json>
 * Keep the JSON file outside the repo.
 */
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });

import { readFileSync } from "fs";
import { decrypt, encrypt } from "../src/lib/crypto";
import type { PrivateDetails } from "../src/lib/private-details";

const file = process.argv[2];
if (!file) throw new Error("Pass the JSON file to lock.");
const details = JSON.parse(readFileSync(file, "utf8")) as PrivateDetails;
const endings = [...details.reissued.citi, ...details.reissued.hdfcInfinia, ...details.reissued.hdfcSwiggy, details.statementDefaults.citi,
  details.statementDefaults.idfc, details.hsbc.premier, details.hsbc.travelOne];
if (endings.some((ending) => !/^\d{4}$/.test(ending))) throw new Error("Every card ending must be four digits.");
if ([...details.forwarders, details.hsbc.dumpSender].some((mail) => !/^[^\s@]+@[^\s@]+$/.test(mail))) {
  throw new Error("Every mailbox must be an email address.");
}

const text = JSON.stringify(details);
const locked = encrypt(text);
if (decrypt(locked) !== text) throw new Error("The locked text didn't open again.");
console.log(locked);
