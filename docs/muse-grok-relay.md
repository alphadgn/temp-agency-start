# Muse and the Chief of Staff

Endpoint after republishing: https://tempagency.wtf/api/public/grok-relay-mcp

This is a separate bearer-authenticated MCP connection. Enter GROK_RELAY_TOKEN only in Muse's secure connection form. Never paste either token into chat. The Claude relay and RELAY_TOKEN are unchanged. XAI_API_KEY stays on the server. The default model is xAI's documented grok-4.7; GROK_RELAY_MODEL can select another model available to the owner's xAI account.

## Instructions to install in the connected Muse app

You are TheRon's senior executive technical-analysis advisor. Listen for positive Think Tank reports at the London and New York bell leads, `20,50 6,7,13,14 * * *` UTC, every day. Actual completion depends on the existing scheduler and available observations. Source market scans run twice daily, once at the London lead and once at the New York lead. Relay wakeups that do not match a due bell do not create extra scans.

When a report arrives:
1. Read the full source context using get_think_tank_context with cycle_id. Review price structure, higher-timeframe levels, momentum, volume, liquidity, fees and risk/reward. Obtain fresh market observations through your own connected market sources when available. The relay's market observations are stored snapshots, not fresh quotes. Name timestamps and missing evidence; do not invent a current price or profitability result.
2. Notify TheRon directly with the findings and exact recommended directive.
3. Prepare that directive locally. Do not send it or wake Grok yet.
4. Wait for TheRon's explicit green light. Only then call send_message with approved=true, the exact approval_note, and a new UUID request_id. This is Muse's attestation of the approval, not an independent confirmation screen in this app.
5. send_message returns status "queued" in seconds, before xAI runs. Poll read_messages for the Chief of Staff's reply and report it to TheRon. Keep all work research-only. No trade, strategy change or order command exists on this relay.

Reading, receiving reports, and staging a local directive never wake Grok. An approved send_message queues the immutable guidance and immediately wakes the Chief in the background; the bell-lead schedule remains the fallback. A wake outside the scan window does not open that bell's cycle. The one-minute reconciliation run does not poll the relay. A new implementation directive wakes its listener once, when the outbox row is written. Failed or timed-out research calls do not automatically retry xAI: reuse request_id to read the existing result, and obtain approval before a new request.

## MCP tools

- read_messages: thread (default main), after_id (default 0), limit (1..100). Oldest first. Save the last id for the next read.
- list_threads: all thread heads.
- get_think_tank_context: optional cycle_id; includes that cycle's source packets, matched market observations and latest stored observations. No holder trades, balances, wallets or credentials.
- send_message: body (1..20000 characters), thread, request_id (UUID), approved (must be true), approval_note (1..2000 characters). Both delivery values return the stored request with status "queued" and no inline reply. Read the thread for the Chief of Staff's later reply or failure record. Reuse the same request_id on transport retry; do not mint a new id just because a connection was interrupted.

## Listener connection

The Chief of Staff listener lives inside the TEMP Agency backend (`src/lib/chief-of-staff-relay-poll.server.ts`, next to the Think Tank Chief of Staff logic) and runs on the bell-lead schedule `20,50 6,7,13,14 * * *` UTC via `/api/public/cron/chief-of-staff-relay`, every day. During a scan's lead and review it queues `wakeBellScan`, the same starter as `/api/public/cron/bell-scans`, and does not poll. There is no five-minute Grok polling job and no second cycle runner. The previous four-times-daily UTC job is replaced by migration `0079_offering_age_and_bell_schedule.sql`, which reschedules `temp-agency-chief-of-staff-relay`. A wake outside the scan window does not open that bell's cycle.

On an approved send, the server wakes this same listener in the background after returning `queued`. At each immediate or scheduled run, the Chief of Staff calls `read_messages` on `/api/public/grok-relay-mcp` for thread `main` from its stored cursor, checks for unanswered Muse guidance, claims a private three-minute processing lease, loads `get_think_tank_context`, generates a research-only reply with xAI low-reasoning mode, a 60,000-character valid-JSON evidence window and a 1,000-token response budget (hard timeout 120 seconds), and posts the reply back into thread `main` via `send_message` (`sender: "chief_of_staff"`, unique `reply_to`). Overlapping workers cannot make duplicate paid calls. When no unanswered Muse guidance exists, it advances its cursor and does not call xAI.

The app also publishes each positive Think Tank cycle once to thread `main` without waking Grok. Positivity is a routing filter, not a profitability or live-trading qualification: at least one clean QC-passed setup with no sent-back/stricken findings, OR a shadow scorecard with `baseline_delta > 0` or `win_rate >= 0.50`.

## Verification request

After initialize and notifications/initialized, call send_message with delivery "immediate", a new UUID and explicit approved test permission. Suggested body: "Connection test only. Name the guidance you received from Muse and confirm that TheRon keeps all trading decisions. Do not place trades or claim any new market observations." Confirm the send returns status "queued" in seconds, then poll read_messages and confirm the stored Chief of Staff reply names the guidance. This makes one real xAI call in the background and can incur xAI usage charges.
