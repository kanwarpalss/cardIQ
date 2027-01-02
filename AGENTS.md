# cardIQ — Project Rules

> Project rules for cardIQ, for any agent that reads `AGENTS.md`.
>
> ⚠️ This file MIRRORS `.claude/CLAUDE.md` from `## Stack` onward. Two agents
> read the same invariants from two paths, so the bodies must never drift.
> `src/lib/project-rules-sync.test.ts` fails the suite if they do — edit BOTH
> files, or the next `npm run test` will tell you which one you forgot.

## Stack

Next.js 16.3.4 (App Router) + React 19.2.8 + TypeScript + Tailwind · Supabase (Postgres + RLS + Google OAuth) · Anthropic API (chat) · Vercel hosting · Gmail read-only API.

## Invariants (break these → break the project)

1. Gmail access **must** stay read-only (`messages.list` + `messages.get`) — never request write scopes.
2. Secrets (Anthropic key, Google refresh token) **must** stay server-side, AES-256 encrypted in `user_settings` — never sent to the client.
3. Every synced transaction **must** dedupe by `gmail_message_id`; every fetched email ID **must** be recorded in `gmail_seen_messages` (success, skip, or error) so no email is ever downloaded twice.
4. Categories are user-editable (2026-11-10). `src/lib/categories.ts` holds only the **defaults** and the one-time regroup moves; the user's own tree and rename/delete aliases live in `user_category_taxonomy` (migration 025). Every add/rename/merge/delete/reorder **must** go through `applyTaxonomyOp()` in `src/lib/category-taxonomy.ts` (it plans the transaction + merchant-rule rewrites the `/api/categories` route runs), and every path that saves a new or reprocessed transaction **must** take its name and category from `loadMerchantFiler()` (`src/lib/merchant-filer.ts`), the one home for the user's own rules, cleaned names, keyword rules and renamed categories (`category-alias-wiring.test.ts` fails the suite otherwise). Screens read one tree: `effectiveTaxonomy()` (ARCH-04).
5. Merchant lookup lives in `findMerchantRule()` (`src/lib/merchant-file.ts`) and **must** keep its order: `raw_name`, then `cleanMerchant(raw)`, then `earlierName(raw)`, because saved rules key on cleaned names, including the names cardIQ gave before Jan 2027. Lines the bank adds itself (`isBankEntry()`) never pay for an order.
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
- Card statements are an audit source, not a sync: `scripts/statements-*.ts` read PDFs from Gmail into `~/.cardiq-statements` (never the repo). Only statements that balance against their own printed totals may add rows, only purchases, refunds and the monthly fee row are added, and every added row's `gmail_message_id` starts `stmt:`. New statements are checked in cardIQ itself (next rule); the scripts are for the older archive. Each checked statement is recorded through `src/lib/statements/checks.ts`. KP unlocks PDFs himself with `statements-unlock.ts`; never type, derive or store a statement password. A wipe deletes `stmt:` rows and clears that record, so statements since November wait for their passwords again; for older ones re-run `statements-reconcile.ts --apply`. Rows a balanced statement proves were never charged (second copies, released holds, declined or receipt-only rows) are removed only by `statements-reconcile.ts --remove-unbilled --apply`, which backs them up and records their emails in `excluded_messages` (migration 023) first. Every path that turns an email into a transaction must skip those IDs (`loadExcludedMessageIds`; `src/lib/excluded-messages-wiring.test.ts` fails the suite otherwise), or reprocess/backfill/wipe re-creates them.
- Cards → Statements (`src/components/Statements.tsx`, `/api/statements`) is where KP types each bank's statement password. It is used once in memory, and never logged, stored or returned (`route.test.ts` fails otherwise). Matching a statement to the ledger has one home, `src/lib/statements/ledger.ts`, used by the screen and by `scripts/statements-reconcile.ts`. Write only through its `settle()`: billed amounts, then missing rows, then the record, because a statement whose rows are in no longer counts as waiting.
- Every standing alert has a Hide button that lasts until KP next signs in (KP, 2 Jan 2027). Use `<Alert>` or `<HideButton>` from `src/components/HideAlert.tsx`, or `hide=` on the Points `<Warn>`; `alert-hide-wiring.test.ts` fails on an alert without one. Where an alert stands in for content, give it `quiet` text, so hiding it never looks like "nothing here". Replies to something just pressed are not hideable. Never key a hide by wording or date: that brings it back early.
- What a charge cost has one home, `src/lib/billed-amount.ts`: the billed amount where a balanced statement proves it, else the alert's. Any new total must use it.
- Money controls (`src/lib/controls/`, PM2 `cardiq-controls` daily at 07:45) write `~/.check-reports/cardiq-controls.json` for AI HQ's `needs-yes` list. `npx tsx scripts/controls-check.ts --all` prints every finding and writes nothing. A source that can't be read must turn the run red (`run.test.ts` breaks each one). Every daily check runs through `scripts/check-job.ts` and reports through `src/lib/check-report.ts`. One payment clears one bill, one credit one refund, one redemption one fall in points. The check never changes the ledger and never contacts anyone. To explain a finding, use the `financial-controller` agent.
- After any bulk import, run `scripts/sync-orders-offline.ts` (dry-run first, `--apply` to write) to match new orders to card charges and flag same-purchase duplicates without needing a live Gmail session — it calls the same `matchOrderToTxn`/`planDedup` the live sync uses.
- To repair orders after a reader improves, run `scripts/recover-stored-orders.ts` (dry run, read the preview, then `--apply --expect=<fingerprint>`), then `sync-orders-offline.ts` the same way. It re-reads saved mail, backs up first, and never touches a row KP decided or an amount under a confirmed link. A shop billed under its company's name goes in `COMPANY_NAMES` in `src/lib/order-match.ts`; names KP confirms are learned by themselves. A guess reaches Spend only as `proposals`, never in `orders`.
- Voucher bonus limits ("Can I buy more?") have one home: `src/lib/voucher-limits/rules.ts`, with sources and the day they were checked. When a bank changes a limit, **add** a period; never edit an old one, or past months get judged by rules that didn't apply yet. Any code that reads the `vouchers` table for display or maths must pass it through `withoutRepeats()` (`src/lib/voucher-repeats.ts`): one code can arrive in several emails (`voucher-repeats.test.ts` fails the suite otherwise).
- **iShop vouchers are read from its public pages in one ordinary browser window** (`scripts/ishop-guest.ts`, used only by the PM2 `cardiq-voucher-catalogue` run). iShop refuses background browsers and plain downloads. Never sign in there, add to a cart, disguise the browser, or unscramble the data feed behind the page. Points and iCash belong to a voucher **amount**, never to a brand, and a voucher shown without points never gets 6X (`src/lib/voucher-finder/ishop.test.ts`).
- **Find vouchers** says what each shop offers through `voucherFacts()` in `src/lib/voucher-finder/comparison.ts` only. Accelerated Rewards and Money Off are an either/or choice, so never add them up. When a shop's page reader learns something new, raise its number in `READERS` (`catalog.ts`): saved pages then count as unread until they are read again, ten a night. Gyftr's `stock_left` is not stock.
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

<!-- BEGIN:hq-continuity — generated block, do not hand-edit.
     Source: AI HQ/System/project-claude-template.md
     Propagate: python3 ~/"AI HQ/System/bin/sync-project-rules" -->

## Continuity — if your session dies mid-task

KP runs several agents (Claude, Codex, ChatGPT, Grok) and **credits expire
mid-task**. This section is here because you may be an agent that never reads
KP's global rulebook — do not assume someone else is handling continuity.

**Before you start**, check whether a previous session was cut off:

```bash
python3 ~/"AI HQ/System/bin/resume"          # add --json if you parse it
```

Exit 3 means nothing to resume. Otherwise it prints what the last agent was
doing, what it had landed, what failed, and what not to redo. **Report that to
KP.** A request to continue or hand off authorizes continuing after reconciling
with git. Otherwise surface the context without taking over an unrelated task.

**While you work**, leave a trail so the next agent can pick up from any
instant. Claude Code and Codex have shared lifecycle hooks, but **check that
your journal is advancing**. Hooks must be loaded/trusted; if they are absent,
write manually using a unique session id (agent + machine + chat/date):

```bash
FR=~/"AI HQ/System/flight-recorder.py"
python3 "$FR" --session "<your-session-id>" --cwd "$PWD" --prompt "<what KP asked>"
python3 "$FR" --session "<your-session-id>" --note "Edit ok path/to/file.ts"
python3 "$FR" --session "<your-session-id>" --note "Bash FAIL npm run build"
python3 "$FR" --session "<your-session-id>" --goal "<goal>" --done "<landed>" --next "<next step>" --tests "<command/outcome or not run>" --blockers "<none or blocker>" --avoid "<do not redo>"
python3 "$FR" --session "<your-session-id>" --close   # only on a clean finish
```

Checkpoint at the first plan, each meaningful milestone, before a risky or
long-running step, at most ~40 actions, and immediately on a limit warning.
Combine it with your next work call; do not send a message just for the note.
**Never close unfinished work.** App exit is not task completion. On entry,
`resume --list`, `--session <id>`, and `--exclude-session <id>` distinguish
parallel chats. Keep separate worktrees separate; never overwrite a peer's WIP.

**Durability:** open journals survive until explicitly completed; closed
journals may age out after 14 days. Journals are for handoff only.
Anything worth keeping goes in `SPEC.md` §9 at session end — git and SPEC.md
are the permanent record, the journal is not.

<!-- END:hq-continuity -->

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:hq-screens — generated block, do not hand-edit.
     Source: AI HQ/Screens.md
     Propagate: python3 ~/"AI HQ/System/bin/sync-project-rules" -->

## Screens — read before touching anything KP looks at

Page, app window, dashboard, chart or report: these eleven rules apply. Each one
is a correction KP had to repeat in 2026. This project's own rules win if they differ.

1. **Leave me in control.** Filter, sort and search sit together on every list. Date choices include 1D and a custom range. What KP can see, he can add, edit and delete.
2. **Answer my question first, fold the rest.** The first view says in plain words what I came to find out and what I can do next. The key number comes first and on the left, its change on the right, big movers visible without a click. A new view is linked from where I'd look for it.
3. **Never bland.** A real theme, tinted cards, colour that means something, a little play.
4. **Say each thing once.** No total, label or heading repeated on the same screen.
5. **Same kind of thing, same look.** One style per control across the whole app. Reuse the existing one before making another.
6. **Hover for the value, click for the story.** Every chart point, bar and row.
7. **Numbers and labels tell the truth.** Rupees in L and Cr with Indian commas, dollars in K, no needless decimals. Label, unit and period match the data beneath them.
8. **The phone is a real screen.** At 390 px wide nothing is cut off, nothing scrolls sideways, and buttons are easy to tap.
9. **Readable at a glance.** Nothing important in grey or in tiny type.
10. **Errors are one plain line with a button that fixes it,** and they clear once it is fixed.
11. **Remember where I was.** Tab, filters, dates and scroll survive a reload and the back button.

**Big change? Rough picture first. Small tweak? Just do it.**

- **Big** means a new screen, tab or section, a redesign, or moving or replacing the main parts
  of a page. Before writing any screen code, show KP one low-fidelity picture: plain boxes, the
  real headings, his real numbers where you have them, phone and laptop side by side. Say in one
  line what question the page answers, then ask one thing: build this? His yes covers the whole build.
- **Small** means everything else: wording, colour, size, spacing, a filter or sort, one control or
  column, a bug fix, or anything he described exactly. Never stop for a picture. **If unsure, it's small.**
- He already approved a picture or plan for it, or nobody is there to answer (a scheduled run)?
  Don't ask. In a scheduled run, leave the big change unbuilt and save the picture for him.

**Before you call a screen done:** run `python3 ~/"AI HQ/System/bin/screen-check" <url>`,
fix what it finds, then open the phone and laptop pictures it saves and judge them as KP
seeing the page cold. The script sees only rules 7, 8 and 9; most corrections are about the
others. Record what you saw: `screen-check --judge <url> --question "<what he opens it to
find out?>" --answer "<what the first view tells him>" --next "<what he can do from here>"`.
If the first view doesn't answer the question, fix the screen.

<!-- END:hq-screens -->
