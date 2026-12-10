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

## 8 December recovery and release result

- Migration 026 installed as `20261208132121`. Real complete/stale/incomplete/wrong-account snapshots, deliberately rolled-back late failure and invalid references behave correctly. Six isolated multi-connection probes show prompt lock refusal, exclusion of concurrent insert/update/delete, available reads and no persisted probe mutations.
- Recovery inserted exactly **670** missing receipts (514 Instamart, 156 Swiggy); another recovery preview returns **zero candidates**. No historical Gmail downloads, re-ingestion or full-history sync.
- Fingerprinted reconciliation saved **389** order changes, then **two** reviewed follow-up changes after the initial pass freed competing associations. Final dry run fingerprint `63a7ae747ffb0df0764a13bc787f9de56f66d7d922c966b4f5d906ecc7cb980c` proposes **zero order/voucher writes**.
- Final audit: **3,354 orders / 592 vouchers / 6,819 transactions / 21,814 seen messages**; 3,002 active orders, 1,009 card links, 62 pending decisions and 194 likely-voucher orders. All original orders, 21 rejected decisions, two manual payment records and their existing allocations survive the private-baseline comparison. Transaction and mail counts are unchanged. Incompatible links, shared order charges, order/voucher-funding conflicts, full-card double attribution, invalid draws and overdrawn vouchers are all **zero**.
- Purchase-import coverage ends **20 July 2026 for Amazon** and **5 July 2026 for Blinkit**. Newer complete purchases require their actual official export/authenticated capture; later refunds and vouchers do not advance these dates.
- An adversarial review caught manually assigned gateway charges being demoted and legacy untagged manual draws moving voucher IDs. Three regressions fail on the prior implementation; manual/rejected rows now stay outside automatic dedup, and existing manual allocations are reserved regardless of their old metadata tags.
- A CPU profile showed repeated evidence-ledger work and whole-ledger date validation. Cached evidence balances (invalidated after each successful split) and stable amount buckets reduced pure calculation from **32.52 seconds to 7.23 seconds**, with the **same full-plan SHA256** on the identical 3,354-order snapshot. Money tolerance edges, extreme finite values, original-order ties, refund/card-zero precedence and successive split budgets have regression coverage.
- Application commits: `b03aa77` → `f221a1c` → `2f861d1`, pushed to canonical `main`. Mini source `2f861d1`: 1,397 tests/typecheck/lint/build/login-health pass; only `cardiq` reloaded, PM2 saved, PID 29130, port 3901, build `mBDd3SoV5n71nDmxXPcqZ`. Later closeout is documentation and extra tests only. Unfinished Rewards work in the laptop checkout was excluded from commits and rollout.
- Vercel production `dpl_GEZYJZ9unxARaDHdzVgthEem5xLY` is **READY** on exact application source `2f861d1550929e2a255e0d2339b13993d9bd1774`, canonical alias unchanged. Both runtimes include the equivalent faster planner.
- **Fresh signed-in December browser check remains pending:** this chat's browser reaches Google sign-in and has no saved account session. November real-account desktop/390px/320px evidence is retained; login-health success is not presented as fresh account visual sign-off. Complete the pending sign-in, then inspect Review details/filters/rejected history and Orders/Spend associations.

## 10 December close-loop readback

KP requested closure and wrap-up. Current checkout `d8acf1c` includes the later rewards release without changing the completed Review recovery. Read-only checks now find **3,358 orders / 858 vouchers / 6,822 transactions / 22,711 seen messages**, 1,012 active card links, 59 pending decisions, 21 rejections, two manual records and 210 likely-voucher orders. Invalid links, shared charges, order/funding conflicts, full-card double attribution, invalid draws and overdrawn vouchers are all zero. The planner preservation audit passes; the exact association preview `ec0169d01642fe1a7a2c035ed936b4fac099c74f1d934924f93ca05009004258` proposes zero writes, and the cached-receipt recovery finds zero candidates. No historical apply or migration was repeated.

The integrated tree passes 1,480 cases in 93 files, TypeScript, lint, login health and all armed doctor checks. The mini serves build `7Cs3JVFXVuOmD-CWbH8cf`; current Vercel production `dpl_GWZize4HhuLSDw2Vt2R8jCFpZdsq` is READY on `d8acf1c`. No rebuild/restart was needed for this documentation-only closeout. Fresh signed-in visual sign-off remains pending because Google login is required and browser control is unavailable in this continuation. It is retained as a known limitation rather than silently claimed complete; the same Amazon/Blinkit source gaps remain.
