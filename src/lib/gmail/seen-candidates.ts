import type { SupabaseClient } from "@supabase/supabase-js";

const IDS_PER_BATCH = 200;
const PARALLEL_BATCHES = 4;
type LegacyTable = "transactions" | "orders";

/** Check the message IDs returned by Gmail without reading the user's whole ledger. */
export async function unseenGmailCandidates(
  supabase: SupabaseClient, userId: string, candidates: readonly string[], legacyTable: LegacyTable,
): Promise<{ idsToFetch: string[]; alreadySeen: number }> {
  const ids = [...new Set(candidates)];
  const batches: string[][] = [];
  for (let i = 0; i < ids.length; i += IDS_PER_BATCH) {
    batches.push(ids.slice(i, i + IDS_PER_BATCH));
  }

  async function lookup(table: "gmail_seen_messages" | LegacyTable, batch: string[]) {
    const { data, error } = await supabase.from(table).select("gmail_message_id")
      .eq("user_id", userId).in("gmail_message_id", batch);
    // A partial answer cannot tell us that an email was never downloaded.
    if (error) {
      console.error(`[gmail/seen] ${table}:`, error.code || error.message);
      throw new Error("Couldn't check which Gmail emails were already synced. Please try again.");
    }
    return (data ?? []).map(row => row.gmail_message_id as string);
  }

  const known = new Set<string>();
  for (let i = 0; i < batches.length; i += PARALLEL_BATCHES) {
    const matches = await Promise.all(batches.slice(i, i + PARALLEL_BATCHES).flatMap(batch => [
      lookup("gmail_seen_messages", batch), lookup(legacyTable, batch),
    ]));
    for (const group of matches) for (const id of group) known.add(id);
  }

  const idsToFetch = ids.filter(id => !known.has(id));
  return { idsToFetch, alreadySeen: ids.length - idsToFetch.length };
}
