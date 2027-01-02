import { syncBank } from "@/lib/gmail/sync-bank";
import { manualSyncRoute } from "@/lib/gmail/manual-sync";

export const POST = manualSyncRoute(syncBank);
