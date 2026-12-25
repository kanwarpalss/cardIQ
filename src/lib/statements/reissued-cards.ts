// Known account chains with different last-four digits across reissues.
// Citi: 6589 → 0817 → 6016. HDFC Infinia: 0204 → 8609 → 5906.
export const REISSUED_CARDS: readonly (readonly string[])[] = [
  ["6589", "0817", "6016"],
  ["0204", "8609", "5906"],
] as const;
