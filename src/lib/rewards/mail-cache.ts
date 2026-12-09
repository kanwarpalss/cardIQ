import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { NormalizedMessage } from "../gmail/mail-source";
import { rewardBody } from "./readers";
import { redactVoucherPins } from "./vouchers";

/** Private local cache also survives dry runs, so review/apply need not download a body twice. */
export async function cachedRewardMail(uid: string, id: string, fetchMessage: () => Promise<NormalizedMessage>, root = join(homedir(), ".cardiq-rewards", "mail")): Promise<NormalizedMessage> {
  if (!/^[a-f0-9-]{36}$/i.test(uid) || !/^[a-f0-9]{1,32}$/i.test(id)) throw new Error("Invalid rewards mail cache key");
  const dir = join(root, uid), path = join(dir, `${id}.json`);
  let raw: string | null = null;
  try { raw = await readFile(path, "utf8"); }
  catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
  if (raw) {
    const m = JSON.parse(raw) as NormalizedMessage;
    if (m.id !== id || typeof m.textBody !== "string" || !Number.isFinite(m.internalDate)) throw new Error("Corrupt rewards mail cache");
    return { ...m, attachments: [] };
  }
  const message = await fetchMessage();
  const cached = { ...message, textBody: redactVoucherPins(rewardBody(message.textBody, message.htmlBody)), htmlBody: "", snippet: "", attachments: [] };
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeFile(path, JSON.stringify(cached), { mode: 0o600, flag: "wx" });
  return cached;
}
