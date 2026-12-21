# Implementation Roadmap

## Architecture audit plan (approved 2026-12-13, see .lovable/plan/architecture-and-implementation-audit-temp-agency-2026-12-13.md)
Decisions recorded: bell times stay (London 07:50, New York 09:20 local); paper moves to one ledger (V14) after a verified cutover; uploads accept trade lists and price bars. Autonomous exchange trading is confirmed; omit the standalone wallet-trading route. Direct and MCP/CLI are separate connection options, never separate safety permissions. The owner supplied https://www.kraken.com/c. Official Kraken docs identify a local stdio CLI/MCP, not a hosted endpoint; the owner confirmed Kraken CLI/MCP is installed. The owner confirmed an HTTPS bridge exists; its actual URL and contract have not been supplied. Open: Robinhood sign-in and asset classes, live trial caps.

### Phase 0, repair
- [x] Apply pending database changes 0065 to 0067 (bell scan tables now exist) and revoke browser execute on two trigger functions (0068)
- [x] Close 32 scan cycles stuck in "running" as failed (records kept)
- [x] Reject link reads on open and rejects only on a click (3 tests)
- [ ] Confirm the next bell slot files an offering (New York 14:20 UTC; cycles were dying mid-run before the repair, cause not yet proven)
- [ ] Relay token in the URL: left accepted, removing it could disconnect the existing Claude relay; needs the owner to confirm the relay sends the token as a header
- [ ] Migration snapshot chain still broken at 0059 (history tool offers no repair; new migrations apply normally)

### Phase 1, risk engine
- [x] Safety gate refuses unreadable or truncated positions, orders and losses; shared live funds reservations exclude paper and reserve unknown sends.
- [x] Safety milestone: 133 regression tests passed; build OK; homepage renders; unauthenticated reconciliation denied; private lease RLS and server-only grants confirmed. No live orders, activation or publish performed.
- [x] Count pending and ambiguous entries in all exposure scopes; serialize holder approvals with a private durable lease (migration 0069)
- [ ] Connect Kraken CLI/MCP: BLOCKED. Checked 2026-12-13: the saved `KRAKEN_MCP_URL` is not an address (no https://, contains spaces; it has the shape of the Claude Code plugin install command from https://docs.kraken.com/home/mcp). Kraken's `kraken-mcp` is a local stdio program and this app cannot start it. Needs from the owner: a real always-on HTTPS bridge address plus an access token, saved as secrets. Verify its tool list read-only before writing any order path; never invent a contract. No code reads `KRAKEN_MCP_URL`. The direct Kraken API connection is unaffected.
- [x] Re-read quote, armed rule, holder eligibility, caps, funds, Automatic authority and safety gate immediately before shared venue sends
- [x] Include ambiguous sends in cron/manual reconciliation; rediscover exact Kraken userrefs and Robinhood client order IDs across bounded open/closed histories; never resend unmatched orders
- [ ] Full-history recovery acceptance on real exchange accounts (requires connected credentials and explicit live test permission)
- [x] Protect every live Kraken partial buy and grow protection as further fills arrive (existing stop retry/alert behavior retained)

### Kraken unlock (direct connection, bridge later)
- [x] Kraken selectable as the live provider on Live Trading Settings; one provider at a time; the other venue's live orders refused by the safety gate; provider cannot change while live is on (migration 0070)
- [x] Activation, balance confirmation and go-live use the chosen provider's venue; Kraken autonomous needs a key confirmed able to trade
- [x] Bridge listed as a second connection method, unavailable until a reachable address and token are saved and verified
- [ ] Holder check on the real signed-in screen and a first capped live Kraken order (needs the owner's wallet session and explicit permission; nothing was activated or ordered)

### Phase 2, canonical trade idea foundation
- [x] Owner-read/server-write `trade_ideas`, client-safe contract, stable fingerprints and state checks; ideas never grant authority (0071)
- [x] All new desk proposals (including CSV-derived rules and paper shorts) captured atomically before proposal insertion, without approval tokens; absent exit evidence stays incomplete (0072, 0073)
- [x] Market scan and Playbook adapters persist real observations before presentation or entry
- [x] Deduplication, owner separation, missing values, failures and expiry regression tests
- [ ] Finish all-source authoritative validation/lifecycle linking, independent tournament and uploaded-history adapters (not an order-authority switch; upload processing belongs to Phase 5)

### Phase 3, bell scans
- [x] Separate London/New York managed schedules: four UTC callbacks daily, timezone-filtered to two research slots; existing desk wakes provide recovery without a new polling job
- [x] Private atomic attempt claim, unique open attempt, abandoned-worker recovery and bounded three-asset batches; incomplete scans never hand off to Muse
- [x] One-hour catch-up window; expired running bell cycles marked failed with retained observations and admin notices
- [x] Distinct ticker/depth observations, actual closed-candle timestamps, stale/future data rejection, contrary book/stop/trend checks; mandatory packet persistence and expired/stricken offering refusal
- [x] New endpoint denies anonymous callers; timing and recovery tests pass; scheduled metadata verified
- [ ] Publish and verify both real scheduled bell deliveries (the new target is not deployed yet); end-to-end batch completion and actual paper credit still untested

### Phase 4, V14 paper
- [x] Corrected the earlier audit finding: the installed `credit_account_paper_close` trigger already returned cash, so no second credit was added
- [x] Bind credits exactly once to the original holder epoch or research week, including archived original balances; missing/ambiguous balances fail the close (0072)
- [x] Added and tested an owner-scoped V14-only close adapter; real close price and known fee required, one atomic closer, no extra balance update
- [ ] Cut over new paper writers/readers to V14 after reconciling legacy open/pending positions; partial fills, tier-fee exits and fenced leases remain. The current desk/tournament ledgers are deliberately untouched

### Phases 5 to 7 (remaining)

- [ ] 5 Uploaded history: trade lists and price bars, validation, walk-forward on full history, staged gate
- [ ] 6 Venues: separate onboarding, Robinhood MCP through confirmCore with reconcile and exits, Kraken unlock, capped live trial
- [ ] 7 Navigation regrouped into six areas

## Focused strategy dropdown
- [x] Deliver a rendered visual mockup
- [x] Show one selected saved strategy or configuration view across available venue/category pages
- [x] Check selection/default rules and safety regressions (59 tests); isolated real dropdown verified at 440px and 1280px with no overflow
- [ ] Verify the real holder strategy page (restored email session redirects to the existing wallet-only gate; no account or trading writes made)


## Notification swipe actions
- [x] Add server-only deletion marker while preserving records and dedupe keys
- [x] Build left Delete, right Mark read, vertical-scroll-safe gestures and opening cue
- [x] Test owner-scoped writes and gesture thresholds (20 tests); isolated real-card touch/mouse/keyboard checks passed
- [ ] Verify real holder feed end to end (restored session still requests wallet connection; real notices were not modified)

## Employed TEMP hiring safeguard
- [x] Lock employed TEMPs, exclude them from Select all and restored/submitted selections
- [x] Refuse active employment in hireTemps without replacing postings; 11 regression tests passed
- [x] Save the hiring safeguards and Help Desk guidance
- [ ] Verify the holder hiring screen end to end (secure restored session redirects to wallet connection; no authentication changes made)

## Personal Strategy Reports P&L
- [x] Add owner-only Paper/Live chart beside the synchronized P&L value with 24h, 7d, 30d and All Time filters
- [x] Test period totals, mode separation and zero-trade behavior (13 tests passed); isolated desktop/mobile zero-state controls checked with no overflow
- [ ] Verify real signed-in Strategy Reports end to end (restored email session fails existing wallet-only gate; no auth changes made)
- [x] Update Help Desk guidance and save the change

## Grok relay
- [x] Add isolated bearer-authenticated MCP relay and private message records
- [x] Connect research-only xAI replies only on explicitly approved Muse requests
- [x] Publish positive reports four times daily without waking Grok
- [x] Supply Muse instructions and read-only latest Think Tank context
- [x] Verify stored message and reply end to end with real xAI and authenticated readback
- [x] Securely configure independent Grok token and xAI key
- [x] Add Chief of Staff backend relay polling job (`0 0,6,12,18 * * *` UTC) on `/api/public/grok-relay-mcp`
- [x] Create managed 4x/day schedule (`temp-agency-chief-of-staff-relay`, `0 0,6,12,18 * * *`)
- [x] Publish the app and confirm `/api/public/grok-relay-mcp` responds as a live MCP endpoint
- [x] Verify production immediate sends return `queued` in seconds and the Chief replies in thread `main` (1.55-second acknowledgement; Chief reply stored in 5 minutes 58 seconds; duplicate returned the stored reply; custom domain queued in 0.58 seconds)

- [x] Apply database migration for `unified_trading_configs` and `safety_gate_decisions`
- [x] Build pure domain modules (`hire-progress.ts`, `unified-config.ts`, `safety-gate.ts`)
- [x] Implement centered 3-tab TEMPs bar (`Your TEMPs`, `Hires`, `Collection`) and `/hires` progress dashboard with re-run training control
- [x] Implement server handlers for unified configuration, suspensions, and 15-step safety gate audit + enforce in live order confirmation (`confirmCore`)
- [x] Redesign `/live-trading` into the Unified Live Trading Configuration with collapsed Kraken pairs dropdown, Agent Governance Matrix, Emergency Controls, and 15-Step Safety Gate Audit panel
- [x] Add unit tests for hire progress, unified config validation, 15-step safety gate, and updated navigation tabs
- [x] Update `src/AGENTS.md` and `src/content/help-desk-guide.md`
- [x] Run unit tests (39 passed) and verify clean build (`build OK`)
- [ ] Holder wallet sign-in visual check on `/hires` and `/live-trading` (requires wallet-linked session in preview)
- [x] Remove rejected recommendations from the Risk Review page (immutable audit retained)
- [x] Market update notifications scroll to Current Market Conditions and highlight until dismissed or another selected
- [ ] Verify rejection and notification flows in the holder's real signed-in page (restored session redirects to wallet connection; domain tests and isolated phone/desktop focus checks passed)

### NFA trade signal data (2026-12-13)
- [x] Remove the Daily risk review & updates tab; `/risk-review` redirects to Strategy > NFA trade signal data
- [x] NFA trade signal data in the Strategy menu, holders of 1+ TEMP, Think Tank market reviews plus OptiTrade/TradingView "Coming soon"
- [x] Owner answer: keep the risk settings editor and daily review for admins, moved to Admin > Risk settings & daily review
- [ ] Signed-in check of both screens (needs the owner's wallet session)

## OptiTrade AI / TradingView signal intake (plan approved 2026-12-14)
- [x] Phase A: private webhook receiver, hashed revocable addresses, append-only alert log, per-strategy switches, admin panel `/admin/signals`, holder history on NFA trade signal data (0074; 12 intake tests)
- [ ] Publish, then the owner creates an address, sets one TradingView alert and fires one real OptiTrade alert (waits on the owner)
- [x] Phase B (owner request 2026-12-14, before a real alert was captured): parser reads stated symbol, side, event, timeframe, prices and fire time; readable alerts are filed as accepted for review, unreadable, stale or future-dated ones are quarantined; nothing becomes a trade idea or an order (26 parser and intake tests)
- [ ] Check the parser against the first real OptiTrade alert once one arrives and adjust the field names it looks for (waits on the owner)
- [ ] Phase C: Think Tank review of accepted ideas (confirm role mapping first), paper qualification only; state per-alert AI cost before switching on

## The Intern (2026-12-14)
- [x] Intern role: rule book (first entry), pipeline role, first Think Tank stage, glossary and Help Desk
- [x] Freshness gate on the Kraken scan: stale 4h base withheld, missing quote or secondary bars flagged; one feed report per run and venue (0075)
- [x] Robinhood top 10 stocks and ETFs pulled in parallel from Robinhood's public market data, run through the same gates, stored separately from crypto; real feed read once from the sandbox (10 of 10 fresh, no setup at that moment)
- [x] NFA trade signal data shows the Intern feed report, the best setup from each venue and the stock list
- [ ] Publish, then confirm the first scheduled run files both feed reports from the live server (Robinhood's public data is not an official feed; if it refuses the live server every stock reads unavailable)
- [ ] Not built, needs the owner's decision: stock setups in the bell offering, Muse review and paper qualification (today they are display research only)
- [ ] Signed-in check of the new sections (needs the owner's wallet session)

## Trading Roadmap (owner directive 2026-12-15)
- [x] `/trading-roadmap` Agency tab, 15 stages in three phases, expandable, links to existing screens only
- [x] Per-holder saved ticks (`roadmap_progress`, 0076), owner read only, server writes; anonymous read and write refused (checked)
- [x] Readiness from the 13 December audit, separate from ticks; qualification and first live execution locked
- [ ] Owner check on the real signed-in page (the wallet gate stops the sandbox): tick, refresh, sign in again
- [ ] Readiness is static audit data: replace labels with live checks stage by stage as each capability is verified

## AI model (2026-12-15)
- [x] Help Desk and risk review call the model from `resolveGptModel` (default GPT-6.3 Astra, fallback GPT-6 Astra, optional `OPENAI_CHAT_MODEL`)
- [x] Daily catalogue check, admin notification for a newer or unserved model, Admin console panel with Check now
- [ ] First stored check and the admin panel on the published site (runs after publish)

## Think Tank Cycle Reports notifications (2026-12-16)
- [x] Daily risk review notice removed; London and New York cycle report notices sent when the Chief files the cycle
- [x] Own notification groups per session, reports page split into London and New York
- [ ] First real notice (next bell after publish) and the signed-in drawer and page, not checked in the sandbox
- [x] Audience: admins plus holders with 10+ TEMPs (owner answer)
- [x] Category health strategy alerts discontinued and old entries hidden; health panels remain, and London/New York bell-cycle reports are the replacement notices
- [x] 2026-12-17: four-hour market scan removed from the desk schedule; market update and bell retry notices discontinued and hidden; cycle report notices only for passing setups

## Agent Registration (ERC-8004 on Robinhood Chain)
- [x] Records for bindings, holder setups and append-only history (migration 0080); one current agent per TEMP
- [x] Agency tab `/agent-registration`: choose a TEMP, register (browser wallet or pasted transaction hash), set up, activate or suspend
- [x] Server check of the real transaction, live ownership before every change, suspension when a TEMP leaves the holder, public agent card
- [ ] First real registration by the owner (needs the owner's wallet and network fee; nothing was sent from here)
- [ ] Registering through WalletConnect from iPhone Safari (today: a browser wallet, or send it elsewhere and paste the hash)
- [ ] Agent runtime: conversations and private memory per holder (not built; identity, setup and status only)
- [x] 2026-12-20: trading commission per agent (migration 0081), off by default, switched in Trading Configuration > Agent Authorization; automatic live buys for a registered, uncommissioned agent refused at the safety gate; suspension removes it (database check run and undone)
- [ ] Owner check on the signed-in screens: commission switch, Agent Registration step 5, and a refused automatic order for an uncommissioned agent (needs the owner's wallet session; no order was sent from here)

## 10 agents per window (2026-12-20)
- [x] Shared scroll box with Jump to TEMP # on Agent Registration, Your TEMPs, Hires, Collection, Record roster, The Floor and Registered agents
- [ ] Owner check on a phone with a large wallet (signed-in pages)

## Live autonomous trading walkthrough
- [x] Shared six-step live instructions, owner commissioning and explicit fail-state guidance
- [x] Notification-style Back/Next cards on Tutorial live and a How it works entry
- [x] Desktop/mobile overview link, six steps, Back, Finish and restart checked at 1280px and 440px; build OK

## Live employee card printouts
- [x] Per-trade asset/exchange labels and complete live trade history
- [x] Clickable cards and synchronized expanded printout for every qualifying holder agent
- [x] Private event-driven updates, reconnect/freshness status, public Kraken bid stream and 15-second fallback mark refresh
- [x] 22 regression tests passed; isolated phone/desktop opening, switching, collapsing, keyboard and no-overflow checks passed; a real public Kraken bid received
- [ ] Real holder dashboard and a private live change end to end: restored session returns to the wallet-only gate; needs the owner's wallet session
