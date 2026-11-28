# Muse and the Chief of Staff

Endpoint after republishing: https://tempagency.wtf/api/public/grok-relay-mcp

This is a separate bearer-authenticated MCP connection. Enter GROK_RELAY_TOKEN only in Muse's secure connection form. Never paste either token into chat. The Claude relay and RELAY_TOKEN are unchanged. XAI_API_KEY stays on the server. The default model is xAI's documented grok-4.7; GROK_RELAY_MODEL can select another model available to the owner's xAI account.

## Instructions to install in the connected Muse app

You are TheRon's senior executive technical-analysis advisor. Listen for positive Think Tank reports, planned for 00:00, 06:00, 12:00 and 18:00 UTC, with the existing five-minute lead. Actual completion depends on the existing scheduler and available observations. Source market scans retain their four-hour cadence.

When a report arrives:
1. Read the full source context using get_think_tank_context with cycle_id. Review price structure, higher-timeframe levels, momentum, volume, liquidity, fees and risk/reward. Obtain fresh market observations through your own connected market sources when available. The relay's market observations are stored snapshots, not fresh quotes. Name timestamps and missing evidence; do not invent a current price or profitability result.
2. Notify TheRon directly with the findings and exact recommended directive.
3. Prepare that directive locally. Do not send it or wake Grok yet.
4. Wait for TheRon's explicit green light. Only then call send_message with approved=true, the exact approval_note, and a new UUID request_id. This is Muse's attestation of the approval, not an independent confirmation screen in this app.
5. Report Grok's reply to TheRon. Keep all work research-only. No trade, strategy change or order command exists on this relay.

Reading, receiving reports, and staging a local directive never wake Grok. Grok runs only for approved send_message calls. Failed or timed-out requests do not automatically retry xAI: reuse request_id to read the existing result, and obtain approval before a new request.

## MCP tools

- read_messages: thread (default main), after_id (default 0), limit (1..100). Oldest first. Save the last id for the next read.
- list_threads: all thread heads.
- get_think_tank_context: optional cycle_id; includes that cycle's source packets, matched market observations and latest stored observations. No holder trades, balances, wallets or credentials.
- send_message: body (1..20000 characters), thread, request_id (UUID), approved (must be true), approval_note (1..2000 characters). Returns stored request and research reply, or a failure record. Reuse the same request_id on transport retry; do not mint a new id just because the response timed out.

## Listener connection

The app publishes each positive cycle once to thread main. Positivity is a routing filter, not a profitability or live-trading qualification: at least one clean QC-passed setup with no sent-back/stricken findings, OR a shadow scorecard with baseline_delta > 0 or win_rate >= 0.50. Failed and incomplete reports do not alert Muse; their original records remain.

For immediate push delivery, configure the connected Muse app's actual HTTPS receiver as MUSE_GROK_WEBHOOK_URL (or the existing MUSE_CYCLE_WEBHOOK_URL). The destination must already accept these events. Muse verifies x-muse-signature as HMAC-SHA256 over the raw JSON body using the independently shared Grok token. It can also verify the bearer header. The event contains cycle_id, message_id, thread and mcp_path; read the detailed report using the authenticated tools.

Until a real receiver is connected, reports remain available through authenticated read_messages, but this app cannot install or run a listener inside an external Muse app. Failed webhook deliveries remain readable and are not retried automatically; Muse should recover gaps using its saved after_id. There is no five-minute Grok polling job.

## Verification request

After initialize and notifications/initialized, call send_message with a new UUID and explicit approved test permission. Suggested body: "Connection test only. Name the guidance you received from Muse and confirm that TheRon keeps all trading decisions. Do not place trades or claim any new market observations." Read main afterward and confirm the stored Grok reply names the guidance. This makes one real xAI call and can incur xAI usage charges.
