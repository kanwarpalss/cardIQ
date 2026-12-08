export type ImportCoverage = { source: string; latest: string | null };
export default function OrderCoverage({ coverage }: { coverage: ImportCoverage[] }) {
  if (!coverage.length) return null;
  const day = (s: string | null) => s ? new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "No import";
  return <details className="rounded-xl border border-amber/25 bg-amber/[0.04] px-3 py-2 text-xs text-mist/70">
    <summary className="cursor-pointer list-none flex flex-wrap items-center gap-x-4 gap-y-1 min-h-8">
      <span className="font-medium text-amber">Missing an order? <span aria-hidden="true">⌄</span></span>
      <span className="flex flex-wrap gap-x-3 gap-y-1">{coverage.map(c => <span key={c.source}>{c.source === "amazon" ? "Amazon" : "Blinkit"} import · {day(c.latest)}</span>)}</span>
    </summary>
    <p className="mt-2 leading-relaxed">These are the latest purchases in your imported files, not a guarantee of complete history. Amazon purchase details need a fresh <strong>Order History CSV</strong> from its data export; Blinkit needs a fresh <strong>order-history JSON capture</strong>. Gmail sync and voucher emails alone cannot fill those gaps. Upload them in Orders → Import &amp; data tools.</p>
  </details>;
}
