# OptiTrade AI / TradingView signal intake

## What this delivers

TradingView alerts from your OptiTrade strategies arrive at a private TEMP Agency address, are stored exactly as received, checked, and shown in the "OptiTrade / TradingView signals" container on NFA trade signal data. Nothing in this work can place, propose or approve an order. Paper and live trading behave exactly as they do today.

## What was inspected

- `trade_ideas` (the shared trade idea record) exists with owner-read, server-only writes, a unique dedupe key and `grants_authority` forced to false. Its allowed sources today are desk_rule, scan, playbook, upload, tournament. Direction allows only long or short.
- NFA trade signal data (`/strategy/signals`) already has an empty OptiTrade / TradingView container marked Coming soon, read through `readSignalData` and gated by `signalAccess` (at least one TEMP).
- Public callback addresses already live under `src/routes/api/public/` (relays and scheduled jobs), each checking a secret before doing anything.
- Think Tank tables exist (`think_tank_cycles`, `think_tank_offerings`, `scan_research_packets`) with a disconfirming Fact Checker gate (`scan-fact-check.ts`) and bell-run retry logic.
- Admin authority is a `user_roles` admin row; notifications go only through `notify`.
- No OptiTrade or TradingView intake code exists.

## Reuse, not duplicate

| Need | Existing piece reused |
| --- | --- |
| Signal record after checks | `trade_ideas` with a new source `optitrade` |
| Dedupe | `trade_ideas.dedupe_key` plus a unique event fingerprint |
| Market data validation | Kraken public reads used by the scan, `disconfirmScan` |
| Review pipeline | Existing Think Tank cycle and offering tables |
| Display | Existing container on `/strategy/signals` |
| Admin controls | Existing Admin screen and `user_roles` check |
| Alerts on problems | `notify` |
| Risk and execution | Untouched. No new path to `confirmCore`, paper or venues |

## Decisions I am assuming (say if any is wrong)

1. One platform-wide feed: your OptiTrade membership feeds one stream, managed by admins, readable by every holder with at least one TEMP. Not one webhook per holder.
2. The secret sits in the address path (TradingView cannot send custom headers). Only its hash is stored; the full address is shown once at creation and on rotation.
3. Request limiting: the platform has no standard limiter. I would add a simple stored per-minute cap on the receiver (for example 60 accepted requests per minute, the rest rejected and logged). It is approximate under bursts. Confirm you accept that, or I leave it out.
4. Signals older than 5 minutes at receipt (by the alert's own timestamp, when it carries one) are marked stale and quarantined.

## Phases

### Phase A: receiver, event log, dashboard (built now)
1. Database:
   - `signal_sources`: the four OptiTrade strategies (2.0 TP-SL, 2.0 HWR, 2.0 Buy-Sell, V1.0), each with its own on/off switch. Admin-managed.
   - `signal_webhook_keys`: hashed secret, created, revoked, last used. Server-only.
   - `signal_events`: every request outcome (accepted, rejected, quarantined, duplicate), raw body untouched, content type, received time, parsed fields when present, reason, fingerprint (unique). Append-only, server-only.
   - Extend `trade_ideas` source check to include `optitrade` (additive).
2. Receiver `POST /api/public/tradingview/<secret>`:
   - Constant-time secret check against stored hashes; unknown or revoked returns a generic 401 with no detail.
   - Body limit 16 KB; JSON or plain text accepted; anything else rejected and logged.
   - Stores the raw event and answers within TradingView's 3 second limit; further processing runs after the response.
   - Secret never logged or returned.
3. Admin panel "OptiTrade AI, TradingView" (Admin screen): connection status, create/rotate/revoke address with copy (shown once), last alert received, counts for total, accepted, rejected, quarantined, duplicate, last processing error, per-strategy switches, paper qualification status (shows "Not started").
4. NFA trade signal data: replace Coming soon with a read-only history table (time, symbol, timeframe, strategy, direction, event type, status, check outcome). Empty state says no alerts have been received. No sample rows.
5. Tests: authorized, unauthorized, revoked, oversized, wrong content type, malformed JSON, plain text, duplicate, and a guard test that the intake modules import no order, paper or credential module.

### Stop point (your section 10)
I hand you: the exact webhook address, TradingView setup steps, a one-alert test procedure. You fire one real OptiTrade alert. I show the exact raw payload received. At this stage every event is stored as "quarantined: format not yet confirmed", because no format is assumed.

### Phase B: normalization from the real payload
- Pure parser written against the captured alert(s): strategy, symbol, exchange, direction (LONG, SHORT, BUY, SELL, EXIT, UNKNOWN), event type (ENTRY, STOP LOSS, TAKE PROFIT, REVERSAL, UNKNOWN), timeframe, prices, quantity, signal time. Missing fields stay empty; nothing is filled in.
- Entry events with a clear direction become a research-mode `trade_ideas` row (source `optitrade`, incomplete until evidence checks exist). Exits, stops and take-profits are recorded as events only and never become a new entry.
- Stale, replayed, ambiguous or symbol-mismatched events are quarantined. A reversal or a signal contradicting an open position or pending proposal is flagged as a conflict and creates nothing.
- Tests for entry, stop-loss, take-profit, reversal, unknown, stale, market data unavailable.

### Phase C: Think Tank review (after B is verified)
- First step: confirm how the current Think Tank roles map to Researcher, Fact Checker, QC Agent, Chief of Staff, Senior Technical Analysis Advisor; this was not verified in this pass.
- An accepted OptiTrade idea is queued as a review item on the existing cycle, with independent market reads; the four stages (OptiTrade signal, verified idea, approved proposal, executed trade) are shown as separate labels.
- Paper qualification pathway only. Any step toward live needs your explicit go-ahead and uses the existing gate unchanged.

## Risks

- OptiTrade's alert text is unknown and may omit prices or timestamps; such alerts stay informational.
- TradingView webhooks require a paid TradingView plan with two-factor sign-in enabled, and send only from fixed TradingView addresses on ports 80/443.
- A secret in the address can leak through screenshots; rotation and revocation cover this.
- AI review of every alert costs credits; Phase C will state the per-alert cost before it is switched on.

## Technical details

- Files: `src/routes/api/public/tradingview/$key.ts`, `src/lib/signal-intake.server.ts`, `src/domain/signal-intake.ts` (pure: size, content type, fingerprint, freshness), `src/lib/signal-intake.functions.ts` (admin and holder reads), `src/components/OptiTradeAdminPanel.tsx`, edits to `strategy.signals.tsx`, `signal-data.functions.ts`, `trade-idea.ts` (source enum), `src/AGENTS.md`, help guide, memory.
- Key: 32 random bytes, base64url; SHA-256 stored; compare with `timingSafeEqual`.
- Fingerprint: SHA-256 of key id + raw body + minute bucket, unique index; a repeat is logged as duplicate.
- RLS on all three tables with no browser policies; reads go through server functions (admin check for the panel, `signalAccess` for the history, which omits raw bodies for non-admins).
- No new secrets from you, no broker credentials, no connectors.
