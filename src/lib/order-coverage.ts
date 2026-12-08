export function importedOrderCoverage(orders: { source?: unknown; kind?: unknown; gmail_message_id?: unknown; order_at?: unknown }[]) {
  return ["amazon", "blinkit"].map(source => {
    const prefix = source === "amazon" ? "amazon-csv:" : "blinkit-json:";
    const times = orders.filter(o => o.source === source && o.kind === "order" && typeof o.gmail_message_id === "string" && o.gmail_message_id.startsWith(prefix))
      .map(o => typeof o.order_at === "string" ? Date.parse(o.order_at) : NaN).filter(Number.isFinite);
    return { source, latest: times.length ? new Date(Math.max(...times)).toISOString() : null };
  });
}
