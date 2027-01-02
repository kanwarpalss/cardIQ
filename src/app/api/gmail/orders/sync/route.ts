import { syncOrders } from "@/lib/gmail/sync-orders";
import { manualSyncRoute } from "@/lib/gmail/manual-sync";

export const POST = manualSyncRoute(syncOrders);
