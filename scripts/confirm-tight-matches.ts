/** Compatibility entry point for the old order maintenance command. */
if (process.argv.includes("--apply")) {
  console.error("Use scripts/sync-orders-offline.ts to preview and apply the shared order matching plan.");
  process.exitCode = 1;
} else {
  void import("./sync-orders-offline");
}
