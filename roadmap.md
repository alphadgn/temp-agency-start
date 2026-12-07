# Implementation Roadmap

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
