import { describe, it, expect, vi } from "vitest";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { selectRewardHeaders } from "./sync";
import { cachedRewardMail } from "./mail-cache";
import type { NormalizedMessage } from "../gmail/mail-source";

describe("mail coverage and cache", () => {
  it("does not hide a recent personalized balance behind eight newer promotional headers", () => {
    const headers = Array.from({ length: 12 }, (_, i) => ({ id: `promo${i}`, from: "mail@mail.all.com", subject: "New offers",
      date: `2026-12-${String(i + 1).padStart(2, "0")}T00:00:00Z` }));
    headers.push({ id: "balance", from: "ALL Accor mail@mail.all.com", subject: "We look forward to seeing you again", date: "2026-10-19T00:00:00Z" });
    expect(selectRewardHeaders(headers, new Date("2026-12-13T00:00:00Z")).has("balance")).toBe(true);
  });
  it("fetches a reviewed email once across dry-run/apply and removes PINs from the cache", async () => {
    const root = await mkdtemp(join(tmpdir(), "cardiq-rewards-test-"));
    const uid = "00000000-0000-4000-8000-000000000001", id = "abc123";
    const read = vi.fn(async (): Promise<NormalizedMessage> => ({ id, subject: "Voucher", from: "gifts@gyftr.com", internalDate: 1000,
      textBody: "Voucher Code ABCDEF1 PIN 987654 Value 1000", htmlBody: "", dateHeader: null, snippet: "", attachments: [] }));
    try {
      await cachedRewardMail(uid, id, read, root); const second = await cachedRewardMail(uid, id, read, root);
      expect(read).toHaveBeenCalledTimes(1); expect(second.textBody).not.toContain("987654");
      const path = join(root, uid, `${id}.json`); expect(await readFile(path, "utf8")).not.toContain("987654");
      await writeFile(path, "{bad json");
      await expect(cachedRewardMail(uid, id, read, root)).rejects.toThrow(); expect(read).toHaveBeenCalledTimes(1);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
  it("rejects path traversal before touching the cache", async () => {
    await expect(cachedRewardMail("../../user", "../mail", vi.fn())).rejects.toThrow(/Invalid/);
  });
});
