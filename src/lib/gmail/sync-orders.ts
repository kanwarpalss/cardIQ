import type { SupabaseClient } from "@supabase/supabase-js";
import type { SyncPassOptions } from "./sync-pass";
import { decrypt } from "@/lib/crypto";
import { pickMailSource } from "@/lib/gmail/mail-source";
import { friendlyGmailSyncError } from "@/lib/gmail/errors";
import { unseenGmailCandidates } from "@/lib/gmail/seen-candidates";
import { parseOrderFromPdfs } from "@/lib/gmail/pdf";
import { isMissingTableError, isMissingColumnError } from "@/lib/supabase/errors";
import { parseOrderEmail, ORDER_DISCOVERY_CLAUSES } from "@/lib/parsers/orders/registry";
import { parseGyftrVouchers, isGyftrSender } from "@/lib/parsers/orders/gyftr";
import { parseIshopVouchers, redactVoucherPins } from "@/lib/rewards/vouchers";
import { rewardBody, REWARD_MIME_BOUNDARY } from "@/lib/rewards/readers";
import { parseAmazonPayGiftCardEmail } from "@/lib/amazon-pay-gift-card";
import { normalizeBrand } from "@/lib/voucher-bridge";
import { isRepeat } from "@/lib/voucher-repeats";
import { reconcileOrderWorkflow } from "@/lib/order-workflow-store";

/**
 * Order-email sync (V2 feature C) — the second Gmail pass, structurally a
 * sibling of /api/gmail/sync (bank pass). Same ARCH-12 trio:
 *   cursor          → gmail_sync_state row with sender '_orders'
 *   seen-IDs store  → gmail_seen_messages (SHARED ledger with the bank pass;
 *                     sender sets don't overlap, and one ledger means no
 *                     email is ever fetched twice by either pass)
 *   filter-first    → Gmail query restricted to ORDER_QUERY_SENDERS
 *
 * After ingesting, runs the order→transaction matcher over all still-
 * unmatched orders (old unmatched orders retry on every run, so orders
 * that arrived before their bank email eventually link up).
 */

const CURSOR_KEY = "_orders";

// First-ever orders sync pulls 2 years. Order emails are ~10× more frequent
// than bank alerts; 2y is enough to enrich every txn KP actually looks at,
// and the SyncPanel backfill menu can widen it explicitly.
const FIRST_SYNC_LOOKBACK_DAYS = 365 * 2;

// Guarded stream writes — see the bank sync route for the full rationale. Once
// the client disconnects, enqueue()/close() throw ERR_INVALID_STATE ("failed
// to pipe response"), which masks the real error. Swallow so the live request
// can deliver its real payload and a torn-down stream never 500s.
function send(controller: ReadableStreamDefaultController, data: object) {
  try {
    controller.enqueue(new TextEncoder().encode(JSON.stringify(data) + "\n"));
  } catch {
    // Client gone / stream already closed — nothing to write to.
  }
}

function safeClose(controller: ReadableStreamDefaultController) {
  try {
    controller.close();
  } catch {
    // Already closed or errored (client aborted). Closing twice is a no-op.
  }
}

export async function syncOrders(supabase: SupabaseClient, userId: string, options: SyncPassOptions) {

  // Validate the columns with bounded reads. Exact counts do not tell us
  // anything about schema compatibility, and these checks are independent.
  const [table, reviewColumn, vouchersTable, splitColumns, duplicateColumn, settingsResult, cursorResult] = await Promise.all([
    supabase.from("orders").select("id").eq("user_id", userId).limit(1),
    supabase.from("orders").select("review_status").eq("user_id", userId).limit(1),
    supabase.from("vouchers").select("id").eq("user_id", userId).limit(1),
    supabase.from("orders").select("card_paid_amount, voucher_paid_amount, voucher_brand_key, payment_evidence")
      .eq("user_id", userId).limit(1),
    supabase.from("orders").select("duplicate_of").eq("user_id", userId).limit(1),
    options.mailSource ? { data: null } : supabase.from("user_settings").select("google_refresh_token_encrypted, gmail_user, gmail_app_password_encrypted")
      .eq("user_id", userId).single(),
    supabase.from("gmail_sync_state").select("last_internal_date, message_count")
      .eq("user_id", userId).eq("sender", CURSOR_KEY).maybeSingle(),
  ]);
  const { error: tableErr } = table;
  if (isMissingTableError(tableErr)) {
    return new Response(
      JSON.stringify({
        error: "missing_orders_table",
        message: "The orders table doesn't exist yet. Run supabase/migrations/011_orders.sql in the Supabase SQL Editor, then sync again.",
      }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  // Migration 014 (review_status) gate — the sync now stamps every match with a
  // review state, so it must exist. Fail once, clearly, like the 011/013 gates.
  const { error: reviewColErr } = reviewColumn;
  if (isMissingColumnError(reviewColErr, "review_status")) {
    return new Response(
      JSON.stringify({
        error: "missing_review_status_column",
        message: "Run supabase/migrations/014_order_review_status.sql in the Supabase SQL Editor, then sync again — it adds the order-review queue.",
      }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  // Migration 015 (vouchers) gate — the sync now stores Gyftr vouchers, so the
  // table must exist. Fail once, clearly, like the 011/013/014 gates.
  const { error: voucherTableErr } = vouchersTable;
  if (isMissingTableError(voucherTableErr)) {
    return new Response(
      JSON.stringify({
        error: "missing_vouchers_table",
        message: "Run supabase/migrations/015_vouchers.sql in the Supabase SQL Editor, then sync again — it adds the Gyftr voucher bridge.",
      }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  const { error: splitColsErr } = splitColumns;
  if (isMissingColumnError(splitColsErr, "card_paid_amount")) {
    return new Response(
      JSON.stringify({
        error: "missing_split_payment_columns",
        message: "Run supabase/migrations/017_split_voucher_payments.sql in the Supabase SQL Editor, then sync again.",
      }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  // Migration 016 (duplicate_of) gate — the sync flags same-purchase duplicates.
  const { error: dupColErr } = duplicateColumn;
  if (isMissingColumnError(dupColErr, "duplicate_of")) {
    return new Response(
      JSON.stringify({
        error: "missing_duplicate_of_column",
        message: "Run supabase/migrations/016_order_duplicates.sql in the Supabase SQL Editor, then sync again — it adds same-purchase de-duplication.",
      }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  const { data: settings } = settingsResult;

  const hasImapCreds = !!(settings?.gmail_user && settings?.gmail_app_password_encrypted);
  const hasOAuthCreds = !!settings?.google_refresh_token_encrypted;

  if (!options.mailSource && !hasImapCreds && !hasOAuthCreds) {
    return new Response(
      JSON.stringify({
        error: "no_gmail_credential",
        message: "Add a Gmail app password in Cards → Settings, or sign in with Google.",
      }),
      { status: 400 }
    );
  }

  if (!options.mailSource && !hasImapCreds && (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET)) {
    return new Response(
      JSON.stringify({
        error: "missing_google_credentials",
        message: "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set in .env.local. Restart the dev server after adding them.",
      }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }

  const { data: cursorRow } = cursorResult;

  const backfillDays = options.lookbackDays ?? null;
  const isBackfill = backfillDays !== null;
  const isFirstSync = !isBackfill && !cursorRow?.last_internal_date;
  if (options.incrementalOnly && (cursorResult.error || !(cursorRow?.last_internal_date > 0) || isBackfill)) {
    return Response.json({ error: "This mailbox needs a manual history import." }, { status: 409 });
  }

  const afterSeconds = isBackfill
    ? Math.floor((Date.now() - backfillDays! * 86400 * 1000) / 1000)
    : isFirstSync
      ? Math.floor((Date.now() - FIRST_SYNC_LOOKBACK_DAYS * 86400 * 1000) / 1000)
      : Math.floor(cursorRow!.last_internal_date / 1000) + 1;

  // Discovery spans Gmail's Purchases category + order-ish subjects + the
  // marketplace senders, so ANY merchant's order confirmation is found — not
  // just the five hardcoded senders. Parsers stay strict downstream.
  const query = `(${ORDER_DISCOVERY_CLAUSES.join(" OR ")}) after:${afterSeconds}`;

  const mailSource = options.mailSource ?? pickMailSource({
    imapUser: settings!.gmail_user,
    imapPass: settings!.gmail_app_password_encrypted ? decrypt(settings!.gmail_app_password_encrypted) : undefined,
    oauthRefreshToken: settings!.google_refresh_token_encrypted ? decrypt(settings!.google_refresh_token_encrypted) : undefined,
  });

  const stream = new ReadableStream({
    async start(controller) {
      const result = {
        fetched: 0,
        new_orders: 0,
        new_vouchers: 0,      // Gyftr + iShop vouchers parsed + stored this run
        vouchers_matched: 0,  // vouchers linked to their funding GYFTR charge
        voucher_linked: 0,    // orders with an evidence-backed voucher drawdown
        duplicates_flagged: 0, // same-purchase duplicate orders flagged for review
        matched: 0,
        matching_changes: 0,
        pending_review: 0, // subset of `matched` that landed at medium/low → await KP's review
        skipped: 0,
        errors: [] as string[],
        is_first_sync: isFirstSync,
        is_backfill: isBackfill,
      };
      let maxInternalDate: number = cursorRow?.last_internal_date ?? 0;
      // Set once if the DB still has migration 011's five-source CHECK — so we
      // surface ONE actionable message instead of one error per D2C order.
      let sourceConstraintHit = false;

      try {
        send(controller, {
          status: "listing",
          message: isFirstSync
            ? "First order sync — scanning 2 years of order emails…"
            : "Checking for new order emails…",
        });

        const allIds = await mailSource.search(query, (foundSoFar) => {
          send(controller, {
            status: "listing",
            message: `Scanning order emails… ${foundSoFar} found so far`,
          });
        });
        send(controller, {
          status: "listing",
          message: `Scanning order emails… ${allIds.length} found`,
        });

        const { idsToFetch } = await unseenGmailCandidates(supabase, userId, allIds, "orders");

        if (idsToFetch.length > 0) {
          send(controller, {
            status: "syncing",
            total: idsToFetch.length,
            message: `Found ${idsToFetch.length} new order email${idsToFetch.length === 1 ? "" : "s"}. Fetching…`,
          });

          const seenBatch: Array<{
            user_id: string;
            gmail_message_id: string;
            txn_id: null;
            raw_subject: string;
            raw_body: string;
            raw_from: string;
            internal_date: number;
          }> = [];

          async function flushSeenBatch() {
            if (!seenBatch.length) return;
            const rows = seenBatch.splice(0);
            const { error } = await supabase
              .from("gmail_seen_messages")
              .upsert(rows, { onConflict: "user_id,gmail_message_id" });
            if (error) {
              console.error(`[gmail/orders] WARN: failed to record ${rows.length} seen IDs`, error.message);
              result.errors.push(`seen-batch flush failed: ${error.message}`);
            }
          }

          for (let i = 0; i < idsToFetch.length; i++) {
            const msgId = idsToFetch[i];
            result.fetched++;

            if (i % 10 === 0) {
              send(controller, {
                status: "syncing",
                fetched: result.fetched,
                total: idsToFetch.length,
                new_orders: result.new_orders,
              });
            }

            let lastSubject = "";
            let lastBody = "";
            let lastFrom = "";
            let lastInternalDate = 0;

            try {
              const full = await mailSource.fetchMessage(msgId);

              const msgInternalDate = full.internalDate;
              if (msgInternalDate > maxInternalDate) maxInternalDate = msgInternalDate;
              lastInternalDate = msgInternalDate;

              const subject = full.subject;
              const fromHeader = full.from;
              const text = full.textBody;
              const html = full.htmlBody;

              lastSubject = subject;
              lastBody = text;
              lastFrom = fromHeader;

              // Gyftr emails are voucher ISSUANCES, not orders — route them to
              // the vouchers table and skip the order pipeline entirely. iShop's
              // "voucher(s) purchased" mails are the same thing; its flight mails
              // hold no vouchers and carry on to the order parsers below.
              const ishopBody = rewardBody(text, html);
              const ishopVouchers = ishopBody.split(REWARD_MIME_BOUNDARY)
                .map((part) => parseIshopVouchers(fromHeader, part)).find((found) => found.length > 0) ?? [];
              if (isGyftrSender(fromHeader) || ishopVouchers.length > 0) {
                const vouchers = ishopVouchers.length > 0 ? ishopVouchers : parseGyftrVouchers(subject, text, html);
                if (ishopVouchers.length > 0) lastBody = redactVoucherPins(ishopBody);
                if (vouchers.length === 0) {
                  result.skipped++;
                } else {
                  // Gyftr sometimes resends an email. A code already saved
                  // from an earlier one is the same voucher, not a new one. If
                  // this check fails, save anyway: every reader hides repeats,
                  // but this email is never fetched again.
                  const { data: known, error: knownErr } = await supabase
                    .from("vouchers")
                    .select("code, brand_key, face_value, purchased_at")
                    .eq("user_id", userId)
                    .neq("gmail_message_id", msgId)
                    .in("code", vouchers.flatMap((vch) => vch.code ?? []));
                  if (knownErr) console.error("[gmail/orders] WARN: couldn't check for repeated vouchers", knownErr.message);
                  const rows = vouchers.map((vch) => ({
                    user_id: userId,
                    gmail_message_id: msgId,
                    code: vch.code ?? null,
                    brand: vch.brand,
                    brand_key: normalizeBrand(vch.brand),
                    face_value: vch.faceValue,
                    purchased_at: new Date(msgInternalDate).toISOString(),
                    valid_till: vch.validTill ?? null,
                    raw_subject: subject,
                  })).filter((row) => !isRepeat(row, known ?? []));
                  const { error: vErr } = rows.length === 0 ? { error: null } : await supabase
                    .from("vouchers")
                    .upsert(rows, { onConflict: "user_id,gmail_message_id,code" });
                  if (vErr) {
                    result.errors.push(`voucher upsert ${msgId}: ${vErr.message}`);
                  } else {
                    result.new_vouchers += rows.length;
                  }
                }
                // Record as seen and move to the next email (skip order parse).
                seenBatch.push({
                  user_id: userId,
                  gmail_message_id: msgId,
                  txn_id: null,
                  raw_subject: lastSubject,
                  raw_body: lastBody,
                  raw_from: lastFrom,
                  internal_date: lastInternalDate,
                });
                if (seenBatch.length >= 50) await flushSeenBatch();
                continue;
              }

              // Amazon Pay's delivery receipt is another voucher issuance. It
              // is intentionally strict, and a balance-less email is only
              // recorded as seen: deriving its value from an order remainder
              // would turn a plausible guess into a false ledger entry.
              const amazonPayVoucher = parseAmazonPayGiftCardEmail({
                gmailMessageId: msgId,
                from: fromHeader,
                subject,
                text,
                receivedAt: new Date(msgInternalDate).toISOString(),
              });
              if (amazonPayVoucher) {
                if (amazonPayVoucher.faceValue == null) {
                  result.skipped++;
                } else {
                  const { error: vErr } = await supabase.from("vouchers").upsert({
                    user_id: userId,
                    gmail_message_id: msgId,
                    code: `amazon-pay:${msgId}`,
                    brand: amazonPayVoucher.brand,
                    brand_key: amazonPayVoucher.brandKey,
                    face_value: amazonPayVoucher.faceValue,
                    purchased_at: amazonPayVoucher.receivedAt,
                    funding_source: "amazon_pay",
                    raw_subject: subject,
                  }, { onConflict: "user_id,gmail_message_id,code" });
                  if (vErr) result.errors.push(`Amazon Pay voucher upsert ${msgId}: ${vErr.message}`);
                  else result.new_vouchers++;
                }
                seenBatch.push({
                  user_id: userId, gmail_message_id: msgId, txn_id: null,
                  raw_subject: lastSubject, raw_body: lastBody, raw_from: lastFrom,
                  internal_date: lastInternalDate,
                });
                if (seenBatch.length >= 50) await flushSeenBatch();
                continue;
              }

              let parsed = parseOrderEmail(fromHeader, subject, text, html);

              // PDF-attachment fallback (cost-gated): only when the body yielded
              // NO items and the message actually carries a PDF. Merchants like
              // IKEA ship every line item in a PDF invoice, never the body.
              if ((parsed?.items.length ?? 0) === 0 && full.attachments.length > 0) {
                const fromPdf = await parseOrderFromPdfs(fromHeader, full.attachments);
                if (fromPdf && fromPdf.items.length > 0) parsed = fromPdf;
              }

              if (!parsed) {
                result.skipped++;
              } else {
                const { error: upsertErr } = await supabase.from("orders").upsert(
                  {
                    user_id: userId,
                    source: parsed.source,
                    kind: parsed.kind,
                    gmail_message_id: msgId,
                    order_ref: parsed.order_ref ?? null,
                    merchant_name: parsed.merchant_name ?? null,
                    total_amount: parsed.total_amount ?? null,
                    card_paid_amount: parsed.card_paid_amount ?? null,
                    voucher_paid_amount: parsed.voucher_paid_amount ?? null,
                    voucher_brand_key: parsed.voucher_brand ? normalizeBrand(parsed.voucher_brand) : null,
                    payment_evidence: (parsed.voucher_paid_amount ?? 0) > 0 ? "email" : null,
                    order_at: new Date(msgInternalDate).toISOString(),
                    items: parsed.items,
                    raw_subject: subject,
                  },
                  { onConflict: "user_id,gmail_message_id" }
                );
                if (upsertErr) {
                  // 23514 = check_violation: source is still limited to the five
                  // marketplaces (migration 013 not run). Shopify/D2C orders
                  // can't save until it is — say so once, clearly.
                  if ((upsertErr as { code?: string }).code === "23514") {
                    if (!sourceConstraintHit) {
                      sourceConstraintHit = true;
                      result.errors.push(
                        "Run supabase/migrations/013_orders_any_source.sql — the orders table still rejects non-marketplace merchants (Shopify/D2C)."
                      );
                    }
                  } else {
                    result.errors.push(`order upsert ${msgId}: ${upsertErr.message}`);
                  }
                } else {
                  result.new_orders++;
                }
              }
            } catch (e) {
              result.errors.push(`fetch ${msgId}: ${(e as Error).message}`);
            }

            // ARCH-12: EVERY fetched ID is recorded — parsed, skipped, or
            // errored — so no order email is ever downloaded twice.
            seenBatch.push({
              user_id: userId,
              gmail_message_id: msgId,
              txn_id: null,
              raw_subject: lastSubject,
              raw_body: lastBody,
              raw_from: lastFrom,
              internal_date: lastInternalDate,
            });
            if (seenBatch.length >= 50) await flushSeenBatch();
          }

          await flushSeenBatch();
        }

        // ── Matching phase — runs even when zero new emails arrived, so
        // orders that predate their bank txn (or migration 011) link up. ──
        send(controller, { status: "matching", message: "Matching orders to transactions…" });

        const association = await reconcileOrderWorkflow(supabase, userId);
        result.matched += association.stats.matched;
        result.matching_changes = association.orderWrites.length + association.voucherWrites.length;
        result.pending_review += association.stats.pending;
        result.duplicates_flagged += association.stats.duplicates;
        result.vouchers_matched += association.stats.voucherFunding;
        result.voucher_linked += association.orders.filter(o => (o.voucher_draws?.length ?? 0) > 0).length;

        // ── Advance the cursor (same contract as the bank sync). ──
        if (maxInternalDate > 0 && (!options.incrementalOnly || result.fetched > 0)) {
          const { error: cursorSaveErr } = await supabase
            .from("gmail_sync_state")
            .upsert(
              {
                user_id: userId,
                sender: CURSOR_KEY,
                last_internal_date: maxInternalDate,
                last_synced_at: new Date().toISOString(),
                message_count: (cursorRow?.message_count ?? 0) + result.fetched,
              },
              { onConflict: "user_id,sender" }
            );
          if (cursorSaveErr) {
            console.error("[gmail/orders] CRITICAL: cursor save failed — next sync restarts from the beginning!", cursorSaveErr.message);
            result.errors.push(`cursor save failed: ${cursorSaveErr.message}`);
          } else {
            await supabase.from("gmail_sync_ranges").insert({
              user_id: userId,
              sender: CURSOR_KEY,
              range_start: new Date(afterSeconds * 1000).toISOString().slice(0, 10),
              range_end: new Date().toISOString().slice(0, 10),
            });
          }
        }

        send(controller, { status: "done", ...result });
      } catch (e) {
        console.error("[gmail/orders] stream error:", (e as Error).message || e);
        send(controller, { status: "error", message: friendlyGmailSyncError(e) });
      } finally {
        try {
          if (!options.mailSource) await mailSource.close();
        } catch {
          console.error("[gmail/orders] Could not close the mail connection.");
        } finally {
          await options.onFinished?.();
          safeClose(controller);
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
