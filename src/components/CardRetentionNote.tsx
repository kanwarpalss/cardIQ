import { HDFC_INFINIA } from "@/lib/cards/hdfc-infinia";

const TERMS_URL = `${HDFC_INFINIA.sources.retention}#page=18`;

/** A sourced condition, not an estimate of bank-qualified spend or a reward. */
export default function CardRetentionNote() {
  return <details className="disclosure-panel mt-4 text-sm" aria-label="Infinia retention condition">
    <summary>HDFC Infinia retention terms</summary>
    <div className="mt-3 space-y-2 text-xs leading-relaxed text-mist/70">
      <p><strong>₹18 lakh in qualifying card spend</strong> · 1 April–31 March · primary + add-ons</p>
      <p>HDFC also accepts <strong>₹50 lakh in relationship value</strong>, based on combined average monthly deposit balances.</p>
      <p>The ₹10 lakh renewal-fee waiver uses the preceding 12 months. Card Year Spend shows recorded purchases and refunds. HDFC determines qualifying spend.</p>
      <a className="text-gold underline" href={TERMS_URL} target="_blank" rel="noopener noreferrer">HDFC terms v4.18 · page 18 ↗</a>
    </div>
  </details>;
}
