# cardIQ Review and order association

Review now presents the receipt, paying merchant, amount and elapsed time in one compact card. Source and sort controls are tucked behind a button on phones; receipts, references and full timestamps expand on demand. Rejected links remain visible after their transaction is cleared. Failed saves retain the row and show an error, and successful decisions refresh both Orders and Spend.

## Matching rules

- Keep amount, debit/refund direction, ownership, five-day search window and exclusive-charge guards.
- A distinctive near-identical merchant name can qualify automatically within two hours. Known billing families retain their delivery-delay allowance. A shared generic word or substring is insufficient evidence.
- Search the entire candidate window before accepting uniqueness. Separate orders competing for one charge stay uncertain, including inferred card/voucher splits.
- Merchant receipts retain priority over gateway echoes through the existing dedup planner. Distinct order references from the same merchant cannot be merged by proximity, directly or through another email.
- Gmail sync, export import and offline reconciliation use one workflow planner. A complete, user-scoped snapshot is read in stable pages; any read failure prevents writes.
- Migration 026 adds a caller-scoped database function. During the RPC only, short table/row write locks compare every snapshot field with exact JSON equality, then save the plan in one transaction. NOWAIT refuses contention promptly; no persistent triggers alter ordinary saves. A stale snapshot, conflicting charge or failed write rolls back the plan. Anonymous access is revoked; existing row security remains active. Migration 025 belongs to the later categories work and is preserved.

## Vouchers and missing orders

- Human allocations reserve their existing voucher IDs first; receipt evidence precedes inferred splits and FIFO guesses. Full direct-card payments cannot also draw voucher balance.
- Predictions require already-issued vouchers, compatible brands, finite amounts and valid dates. Voucher funding charges remain reserved. Inferred splits require the entire remainder, without rounding away a shortage.
- Instamart receipts from both the older Swiggy sender and the separate Instamart sender use their own format. Swiggy Money can fund Instamart; Instamart-specific instruments cannot fund restaurant orders. [Swiggy's payment documentation](https://mcp.swiggy.com/builders/blog/2026-09-30-swiggy-money/) supports the wallet acceptance rule.
- Swiggy gift-card and UPI rows no longer masquerade as direct-card payments. Explicit wallet-only receipts store a zero card portion.
- Recovery of cached receipts is read-only by default, fingerprint-guarded when applied, and never downloads mail or overwrites an existing order. It is separate from Gmail history backfill.
- Amazon and Blinkit purchase coverage reflects their imported files, independently of new refunds or vouchers. Newer purchase history still requires the real export/capture; coverage dates never claim completeness.

## Validation

The full test suite, typecheck, lint, whitespace check and production build pass. Differential probes expose the previous shared-word, substring, future-voucher, invalid-date, short-split and distinct-reference bugs. New tests cover cached receipt recovery, payment portions, reverse ambiguity, funding reservations, manual allocations, failed saves, double clicks, rejected history, pagination and stale snapshots.

The November draft's authenticated browser checks covered desktop, 390px and 320px layouts, combined amount/source search, filter disclosure, full receipt details and rejected history without saving decisions. The draft survived the laptop reset in Git backup `a01b80c` and was restored on 8 December alongside the newer categories/deals releases.

KP approved migration, recovery and rollout on 8 December. The initial global-trigger design was refused by automatic review; the narrower RPC-only NOWAIT design passed 20 isolated PostgreSQL cases (including real RLS roles, foreign UUIDs, malformed money, aggregate overspending, shared funding batches, manual/rejected protection and late-failure rollback) before production installation. The same harness fails on the November migration because it accepts ID-only snapshots. `scripts/verify-order-workflow-isolated.mjs` runs without production credentials; `scripts/verify-order-workflow.ts` probes the installed function using real snapshots and deliberately rolled-back writes.
