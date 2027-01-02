# cardIQ — Project Rules

> Loaded ONLY in cardIQ sessions. Stacks with global CLAUDE.md.
>
> ⚠️ Everything from `## Stack` onward is MIRRORED in `/AGENTS.md`, which a
> second LLM reads. Edit BOTH files together — `src/lib/project-rules-sync.test.ts`
> fails the suite if they drift.

## Stack

Next.js 16.3.4 (App Router) + React 19.2.8 + TypeScript + Tailwind · Supabase (Postgres + RLS + Google OAuth) · Anthropic API (chat) · Vercel hosting · Gmail read-only API.

## Invariants (break these → break the project)

1. Gmail access **must** stay read-only (`messages.list` + `messages.get`) — never request write scopes.
2. Secrets (Anthropic key, Google refresh token) **must** stay server-side, AES-256 encrypted in `user_settings` — never sent to the client.
3. Every synced transaction **must** dedupe by `gmail_message_id`; every fetched email ID **must** be recorded in `gmail_seen_messages` (success, skip, or error) so no email is ever downloaded twice.
4. Categories are user-editable (2026-11-10). `src/lib/categories.ts` holds only the **defaults** and the one-time regroup moves; the user's own tree and rename/delete aliases live in `user_category_taxonomy` (migration 025). Every add/rename/merge/delete/reorder **must** go through `applyTaxonomyOp()` in `src/lib/category-taxonomy.ts` (it plans the transaction + merchant-rule rewrites the `/api/categories` route runs), and every path that assigns a category to a new or reprocessed transaction **must** use `resolveTxnCategory()` with `loadCategoryAliases()` so a renamed category never comes back from a sync (`category-alias-wiring.test.ts` fails the suite otherwise). Screens read one tree: `effectiveTaxonomy()` (ARCH-04).
5. Merchant lookup **must** stay two-pass: `raw_name` first, then `cleanMerchant(raw)` — display overrides key on cleaned names.
6. Order matching is **merchant-first**: a D2C brand's own email (with item detail) always claims a transaction before a payment-gateway (Razorpay) confirmation for the same charge. `orderMatchRank()` sorts by richness before matching, but sorting alone only holds WITHIN one sync run — across runs a poorer email can claim a charge before a richer one exists. `planDedup()` (`src/lib/order-dedup.ts`) is the reconciliation pass that fixes this retroactively (transfers a stray charge from a poorer duplicate to the richer primary); it's the single source of truth used by both the live sync and any heal script — never re-implement this logic inline (2026-07-15 fix).
7. The Gyftr ledger is **evidence-first, then best-effort**: issuance emails are matched as aggregate batches to one funding charge. Drawdowns run two tiers via `reconcileWithInferred()` — (a) EVIDENCE (receipt-stated portions, or a unique affine card-plus-voucher remainder that covers the order) always claims voucher balance first; (b) an INFERRED-FIFO layer then draws the *remaining* balance down, oldest-first, against UNMATCHED same-brand orders placed after the voucher purchase (`isInferredFifoEligible`), tagged `evidence:"inferred_fifo"` inside `voucher_draws` so the UI can show "likely" vs "confirmed". Hard rules: a card-matched order is NEVER voucher-attributed (that double-counts the card spend); evidence is never displaced by a guess; never erase an existing `inferred_split`/`inferred_fifo` during a generic reparse. Use `scripts/reconcile-voucher-ledger.ts` for historical repair (2026-07-25 hybrid model, per KP, superseding the 2026-07-21 evidence-only rule).
8. Courier/logistics senders (Shiprocket, Delhivery, Bluedart, Ekart, etc. — see `isLogisticsSender()` in `src/lib/parsers/orders/registry.ts`) **must never** be parsed as orders. They only ever relay fulfilment status for a purchase made elsewhere; their totals/items are noise that evades dedup (courier name ≠ merchant, no shared order_ref, dated days after the real order). Reject by SENDER before any parser runs — do not try to catch this via subject-text patterns alone, since a real merchant's "delivered" receipt (Swiggy/Instamart) and a courier's "delivered" ping look identical in text (2026-07-22 fix).

## Critical files (read before modifying)

| File | Why |
|---|---|
| `src/app/api/gmail/sync/route.ts` | Sync core: cursor logic, seen-message tracking, dedup — careless edit = silent data loss or re-download storms |
| `src/lib/parsers/axis.ts` (and sibling bank parsers) | Regex parsers — a small change silently drops transactions |
| `src/lib/categorize.ts` + `src/lib/categories.ts` | Category rules + canonical list — divergence breaks UI/backend agreement |
| `src/lib/merchant-clean.ts` | Cleaned names are mapping keys — changing cleaning logic orphans existing overrides |
| `src/lib/cards/registry.ts` | Card specs (milestones, senders) — sender lists gate what the sync even sees |
| `supabase/migrations/` | Migrations run manually in order — never edit an applied migration, only add new ones |

## Deployment

- Local dev: `npm run dev` at repo root → http://localhost:3901. The command refuses to start if another app owns cardIQ's dedicated port.
- Production: Vercel — auto-deploys on `git push origin main` (solo, direct-to-main)
- Env vars per SPEC §8 **must** be mirrored in Vercel project settings
- Supabase migrations run manually in the SQL Editor, in numeric order

## Test commands

- `npm run test` (vitest) — **must** pass before any commit
- `npm run typecheck` + `npm run lint` — must be clean before declaring done
- Parser changes **must** ship with a regression test that fails on the old code (TEST-01)

## Project-specific rules

- **This repo is public (KP's choice, 2026-12-26).** Never commit real amounts, card endings, email addresses, names, addresses, points balances or order numbers, in code, tests, comments, notes or commit messages. A test built from a real email keeps the wording and layout and swaps in made-up details that still add up. Values the code itself needs live locked in `src/lib/private-details.ts`.
- Sync changes must be tested against real synced data counts (`new_txns`, `gmail_seen_messages` rows), not just code reading (TEST-02).
- "Load full history" (5-year backfill) is long-running (20–30 min) — never interrupt it, and never trigger it as a casual test.
- Amounts are money: parser/aggregation logic is boundary-prover territory (₹ formats, lakhs separators, reversals/refunds).
- Blinkit has no email/export path: its only complete source is the authenticated browser collector (`scripts/blinkit-browser-collector.ts`). The order-detail endpoint is **POST**, uses the `order_details_v2` deeplink ID format, and Blinkit 429-rate-limits concurrent detail fetches — the collector fetches serially with adaptive backoff, never in parallel. Amazon's complete source is the user's official "Request Your Information" export; the real amazon.in file is `Your Amazon Orders/Order History.csv` (NOT `Retail.OrderHistory.1.csv`, which is Amazon US's filename). Both import scripts dry-run by default; do not claim either history is complete until its real source file has been imported and audited. Amazon's CSV has a `Shipment Item Subtotal` column that repeats a per-SHIPMENT total on every item row of that shipment — never sum it as a per-item price (use `Total Amount`/`Total Owed` instead); this inflated real totals before the 2026-07-22 fix.
- Sender lists gate what the sync fetches, and `gmail_seen_messages` only holds what it fetched, so a bank moving to a new address is invisible to anything reading that table (HSBC, 2026). The missing-charge watch (`src/lib/gmail/charge-watch.ts`, run daily on the mini by PM2 `cardiq-watch`) therefore also searches the mailbox itself (`src/lib/gmail/mailbox-watch.ts`) and checks for quiet cards and transactions with no card. When a bank's sender changes, add it to that card's `gmail.senders`. It writes `~/.check-reports/cardiq-charge-watch.json` on the mini, which AI HQ's `needs-yes` list collects. It has no web address and no secret; keep it that way.
- A parser result with no 4-digit card is refused centrally in `parseTxnEmail`: a row with no card shows under no card in any tab. Never default a card number to `""`.
- Card statements are an audit source, not a sync: `scripts/statements-*.ts` read PDFs from Gmail into `~/.cardiq-statements` (never the repo). Only statements that balance against their own printed totals may add rows, only purchases, refunds and the monthly fee row are added, and every added row's `gmail_message_id` starts `stmt:`. `npm run statements` runs the whole month for every bank in `src/lib/statements/families.ts` (`-- --list` only lists what is waiting), and each checked statement is recorded through `src/lib/statements/checks.ts`. KP unlocks PDFs himself with `statements-unlock.ts`; never type, derive or store a statement password. A wipe deletes `stmt:` rows: re-run `statements-reconcile.ts --apply` after one. Rows a balanced statement proves were never charged (second copies, released holds, declined or receipt-only rows) are removed only by `statements-reconcile.ts --remove-unbilled --apply`, which backs them up and records their emails in `excluded_messages` (migration 023) first. Every path that turns an email into a transaction must skip those IDs (`loadExcludedMessageIds`; `src/lib/excluded-messages-wiring.test.ts` fails the suite otherwise), or reprocess/backfill/wipe re-creates them.
- What a charge cost has one home, `src/lib/billed-amount.ts`: the billed amount where a balanced statement proves it, else the alert's. Any new total must use it.
- Money controls (`src/lib/controls/`, PM2 `cardiq-controls` daily at 07:45) write `~/.check-reports/cardiq-controls.json` for AI HQ's `needs-yes` list. `npx tsx scripts/controls-check.ts --all` prints every finding and writes nothing. A source that can't be read must turn the run red (`run.test.ts` breaks each one). One payment clears one bill, one credit one refund, one redemption one fall in points. The check never changes the ledger and never contacts anyone. To explain a finding, use the `financial-controller` agent.
- After any bulk import, run `scripts/sync-orders-offline.ts` (dry-run first, `--apply` to write) to match new orders to card charges and flag same-purchase duplicates without needing a live Gmail session — it calls the same `matchOrderToTxn`/`planDedup` the live sync uses.
- To repair orders after a reader improves, run `scripts/recover-stored-orders.ts` (dry run, read the preview, then `--apply --expect=<fingerprint>`), then `sync-orders-offline.ts` the same way. It re-reads saved mail, backs up first, and never touches a row KP decided or an amount under a confirmed link. A shop billed under its company's name goes in `COMPANY_NAMES` in `src/lib/order-match.ts`; names KP confirms are learned by themselves. A guess reaches Spend only as `proposals`, never in `orders`.
- Voucher bonus limits ("Can I buy more?") have one home: `src/lib/voucher-limits/rules.ts`, with sources and the day they were checked. When a bank changes a limit, **add** a period; never edit an old one, or past months get judged by rules that didn't apply yet. Any code that reads the `vouchers` table for display or maths must pass it through `withoutRepeats()` (`src/lib/voucher-repeats.ts`): one code can arrive in several emails (`voucher-repeats.test.ts` fails the suite otherwise).
- To check the deal finder, run `npm run deals:status` (read-only: stored deals, `deal_runs`, `deal_seen_items` by outcome, the Deals screen's health line and ranked live list; `--help` for section flags) and `npm run deals:status -- --mini` for the PM2 `cardiq-deals` settings on the Mac mini. Never write a throwaway `.probe.ts` or pipe `pm2 jlist` into inline code for this; extend `scripts/deals-status.ts` / `src/lib/deals/status.ts` instead.
- Points (Plan, Transfer map, My points, Deals) has one home for each fact: programme and card names, alliances and colours in `src/lib/points/labels.ts`; bank rates in `transfer-partners/cards.ts`; programme rules and links between programmes in `transfer-partners/programs.ts` and `partner-guides.ts`; when points expire, whether two people can share them and who can book for whom in `transfer-partners/member-rules.ts` (dated, with sources); every write in `src/components/points/saves.ts`. A named card or a `loyalty_accounts.owner` belongs to a family member: Plan uses the whole family's points, but moves them between people only where `member-rules.ts` has a `share`, and no email ever updates an owned row. An expiry date moves by itself only on proof from an email (`src/lib/rewards/activity.ts`), never from a typed balance. The email job overwrites a balance only with a newer one, so never date a hand edit that didn't change the balance, expiry or status.
- Trip prices (`award_prices`, migration 029) are only ever written by `refreshPlace()` in `src/lib/award-prices/refresh.ts`, used by both the "Check prices again" button and the mini's PM2 `cardiq-prices`. A price the model reports is saved only if `evidence.ts` finds it in the page the model read, in the row for that programme, place and cabin; loosen that and made-up prices get in. A failed check never removes a saved price. Look-ups spend KP's Anthropic credit (about a rupee a place on Haiku 5.5): never re-run the full fill, raise `BUTTON_LIMIT` / `MOST_PLACES`, or move to a dearer model as a casual test. `npx tsx scripts/refresh-prices.ts` with no flags is free and lists what is due.
- "Unlock and update" (`/api/rewards/statement-balance`) takes the password KP types, uses it once in memory, and never logs, stores or returns it (its test fails otherwise). What each card's statement gives has one home, `STATEMENTS` in `src/lib/balances/statement-unlock.ts`: `read` (a layout cardIQ has seen and checks), `pick` (layout unseen, so the person taps their balance) or `earned` (the month's points only, added to a typed balance and marked "about" by the note's `About: ` prefix). Never guess a balance from an unseen layout. The password pattern shown beside the box comes from `src/lib/statements/password-hints.ts`, built on `passwords.ts` with a made-up name and date, never the person's own.

## Current Handoff

**The handoff lives in `SPEC.md` §9, not here.** Two rolling logs for one fact
drift the moment either is edited, and this copy had already gone stale by a
month (global CLAUDE.md §8: SPEC.md is the single living source of truth; never
keep a parallel rolling log). Read SPEC.md §9 "Start Here — Current, Verified
State" for what is true right now, and §6 for how it got that way.
