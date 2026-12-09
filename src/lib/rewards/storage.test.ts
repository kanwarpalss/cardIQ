import { expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ensureRewardsBucket, loadRewardsState, saveRewardsState } from "./storage";
import { emptyRewardsState } from "./types";
const UID = "00000000-0000-4000-8000-000000000001";
const fake = (publicBucket = false, readError: string | null = null) => {
  const upload = vi.fn(async () => ({ error: null as null | { message: string } }));
  const download = vi.fn(async () => ({ data: new Blob([JSON.stringify(emptyRewardsState(UID))]), error: readError ? { message: readError } : null }));
  const getBucket = vi.fn(async () => ({ data: { public: publicBucket }, error: null }));
  const from = vi.fn(() => ({ download, upload }));
  const sb = { storage: { getBucket, from } } as unknown as SupabaseClient;
  return { sb, upload, download, from };
};
it("a public audit bucket is refused rather than leaking private financial evidence", async () => {
  const f = fake(true);
  await expect(ensureRewardsBucket(f.sb)).rejects.toThrow(/private/);
  await expect(loadRewardsState(f.sb, UID)).rejects.toThrow(/private/);
  expect(f.download).not.toHaveBeenCalled();
});
it("a denied download is a failure, never an empty new healthy state", async () => {
  await expect(loadRewardsState(fake(false, "Permission denied").sb, UID)).rejects.toThrow(/download/);
});
it("an audit upload failure propagates even after financial writes succeeded", async () => {
  const f = fake(); f.upload.mockResolvedValue({ error: { message: "Storage unavailable" } });
  await expect(saveRewardsState(f.sb, emptyRewardsState(UID))).rejects.toThrow(/upload/);
});
it("downloads only the selected authenticated owner path", async () => {
  const f = fake(); await loadRewardsState(f.sb, UID);
  expect(f.download).toHaveBeenCalledWith(`${UID}/state.json`);
});
