# Roadmap

## 2026-11-23: indicator coverage and review staging
- [x] Add informational Fibonacci zones, Ichimoku and Bollinger Bands to closed-candle four-hour updates, plus opt-in hourly Fibonacci/Ichimoku strategy filters; numeric tests and real public BTC candle calculations verified.
- [x] Replace the Apply text-export bypass with paper-only staging and enforce PASSED/PASSED WITH CAUTION on server preparation and decisions; separate exact-config qualification and reserve checks preserved.
- [ ] Equity execution remains blocked by the attachment's live-disabled instruction and unavailable verified Robinhood tool/account/order/reconciliation contracts; resolve the conflicting request before exposing placement.
- [ ] Attachment follow-up: scheduler/adapter/status work is a separate four-step brief; missing IMG_8582 and a reproduced inactivity-session error prevent verification of that reported issue.
- [ ] Signed-in Apply confirmation and indicator-card readback: restored requester session redirects to the existing wallet gate, so the holder flow remains unverified. No bypass, publish, real orders or production data writes.

## 2026-11-15: Robinhood Agentic MCP
- [x] Add encrypted, server-only OAuth pending/connection storage, same-origin HTTPS callback, PKCE/DCR, refresh lease and disconnect. Additive migration applied; existing credentials unchanged.
- [x] Discover advertised MCP tools, persist catalog/mapping and fail closed on missing or changed capabilities; read-only accounts/balance verification uses only explicitly read-only advertised tools.
- [x] Add Agentic settings and crypto/equity connection readback without altering crypto or Kraken execution.
- [x] Route checks always save placed=false; tested review-before-place and pending-human-approval preparation. No equity placement endpoint exposed.
- [x] 48 focused OAuth/security/trading tests pass; preview build OK; invalid callback redirects safely without leaking parameters.
- [ ] Real OAuth/tools/account readback and authenticated desktop/mobile settings acceptance: requester session hits existing wallet gate; requires wallet-verified session, Robinhood Agentic beta authorization and revised HTTPS callback deployment. Not published; no orders placed.
- [ ] Future live equity placement: blocked pending actual advertised input/output contract, account selection, supervisor integration and reconciliation verification; never substituted the crypto executor or bypassed its gates.

## 2026-11-14: Agency Automation box and current-page menu
- [x] Move the existing Automation box out of the global header area to Agency/My Desk, immediately above Desk details only.
- [x] Highlight the menu's current section across child pages using Classic/Smooth theme tokens.
- [x] 27 focused tests pass; preview build OK; mobile menu and child-page highlight checked in both displays/themes; Automation removed from shared shell.
- [ ] Signed-in Agency visual readback requires a wallet-verified holder session unavailable here; dashboard placement is implemented above Desk details. No publish or trading changes.

## 2026-11-14: Smooth default and OpenSea Listed
- [x] Make Smooth the default, preserving explicit Classic choices and independent theme.
- [x] Replace unavailable Listed value with verified OpenSea listing data, never a guessed count; mobile reads 86 (3.9%).
- [x] 22 focused tests pass, preview build OK, mobile homepage and saved display reload verified; no publish or trading changes.

## 2026-11-12: preview-only Classic / Smooth display
- [x] Landing-only Display switch, device persistence and before-paint html preference, independent light/dark theme.
- [x] Smooth semantic tokens and grouped presentation across app; existing artwork, banner and scroll retained.
- [x] Tappable unavailable Assign with brief orange shake, no assignment write on blocked taps.
- [x] Display tests and desktop/mobile public checks, both themes at 320/390px, reload/navigation; actual Assign feedback checked in isolation without writes.
- [ ] Signed-in job-board acceptance remains blocked by the lack of a verified holder session; no auth bypass or authenticated exchange calls.
- No publish, migrations, production writes, live activation or changes to separate v14 work.

## Requested 2026-11-08: holder workflow and homepage
- [x] Pre-paper opportunity observations -> Research -> Fact-check -> explicitly paper-only QC -> gated Trade paper; durable cycle readback on Daily risk review
- [x] Wallet-gated real venue balance confirmation in existing Go live; fresh holder/venue confirmation rechecked server-side, no live settings changed
- [x] Frozen per-TEMP paper strategy choice, atomic holder-lease/open-cycle locking, other choices greyed out; live still uses single holder-wide armed strategy
- [x] Six-frame paper/live illustrated modal carousel; both Help Desk top choices launch directly; phone/desktop carousel tested
- [x] Unread bubbles at floating review/update icon bottom edge; each opens its severity group, main icon shows all, shared read-state feed
- [x] Signed-in home roster before performance; newest open trade per TEMP, otherwise most recent completed; paged summary leaves full chart/history intact
- [x] 157 focused workflow/paper-isolation/trading-safety tests pass; preview build clean; no publish or real orders
- [ ] Real holder suggestion cycle, decision and balance readback: managed requester session redirects to home through existing wallet gate; requires holder's wallet-verified preview session, not a gate bypass
- [ ] Signed-in mobile/desktop roster, strategy choice and real notification acceptance: same verified-holder session blocker
- [ ] Full qualification remains waiting for genuine holdout/walk-forward/DSR evidence; pre-paper QC never claims live qualification

## Done 2026-10-01
- [x] Practice money removed everywhere; practice tables dropped; L2 desk is Research Desk II
- [x] Kraken connect shows the real cause; one shared balance reader (USD/USDC/USDT/fiat, suffixes merged)
- [x] Trading control: Running / Paused / Stopped (stop cancels this app's open orders)
- [x] Automatic mode (server-side decision step, notice emails, caps required)
- [x] Arming creates the schedule; 5-minute cron; no wallet signatures

## Done 2026-10-03
- [x] Shared artwork controls restricted to the designated administrator wallet; full image fits the fixed viewport behind pages, with the header unchanged

## Done 2026-10-04
- [x] Robinhood chart legend uses the brand token; active live venue colour stays inside the time pill, including the combined venue and paper-only states
- [x] Range pill focus indicator stays inside the border; hidden chart table cannot widen the page; global page cannot pan horizontally on phones

## Done 2026-10-05
- [x] Help Desk minimize keeps the thread and stream, unread dot, X clears after confirm
- [x] Saved Agency Settings read on every run and decision: roles, Ask/Auto, one Automatic/autonomous switch, promotion countersign
- [x] /signup and /signin wallet pages with clear states and next= redirect
- [x] Proposals on My Desk: what approving does, decline reason, live row updates

## Done 2026-10-05 (later)
- [x] Perfect Pullback strategy kind, indicators, checklist on My Desk
- [x] Exits engine: positions, native Kraken stop, trims, trail, topping tail, target, max hold; exits ignore the kill switch
- [x] Robinhood exit skeleton refusing until configured

## Open
- [ ] Live Pullback round trip on Kraken: waits on a connected key with create and cancel order permission
- [ ] Signed-in checks of /signin, /signup and Decide: wallet-only login cannot be driven from this sandbox; verify after publishing
- [ ] Live end-to-end Kraken order, auto placement and Stop cancel: waits on a real Kraken key being connected
- [ ] Approval and notice emails: wait on a mail sender key

## 2026-10-21: autonomous trading fixes + venue UI
- [x] A1 Research never replaces trading (and full work-record reads, no 1000-row cut)
- [x] A2 Kraken pricing: noise no longer drops pairs; per-pair skip reasons on the run record; kraken_public health
- [x] A3 Drawdown ceiling: worst case uses stop when a stop exists; ceiling restored, not raised; My Desk shows the stake that fits vs Kraken minimum
- [x] A4 Robinhood "not connected" wherever selected
- [x] A5 Paper desk run for the founder, report notes and rule checks
- [x] B Strategy page sub-tabs (Kraken CLI / Robinhood CLI / User data), exit + venue columns, exits engine for user strategies
- [x] C VenueSurface + venueSurfaceClass, colour-code Kraken/Robinhood containers
- [x] D One Go live dialog + single transaction; Go paper; Stop live
- [x] Help Desk guide, AGENTS.md, tests, scan
- [ ] Help Desk answers: venue chips inside chat replies not done (answers are free text)

## 2026-10-21 (late): broken links + strategy menu
- [x] Diagnose and fix Employment Record, "Full track record" and Strategy loading on mobile; loading state, error boundary with Retry, bounded reads
- [x] Test: those routes render their heading with a 2,000-event history
- [x] Strategy tab opens a menu from a strategy-source registry; /strategy/$source pages; /strategy redirects; links updated
- [x] Help Desk guide, build, tests, security scan

## 2026-10-22: take-profit carry-over, user strategy, push, short (paper), candles
- [x] 1 Take-profit/trailing/max-hold carried from rule to position; backfill 3 open founder positions; test
- [x] 2 Report: research fix code path + latest cron evaluations
- [x] 3 "My Kraken strategy" (User data, kraken, unarmed) via server save path; editable numbers on cards
- [x] 4 Web Push: manifest, service worker, VAPID, push_subscriptions, Profile toggle + test, fill pushes
- [ ] 4b Real-phone push check: waits on publishing and the founder turning it on from the Home Screen app
- [x] 5 Short (paper) source, kind short, mirrored exits, Go live disabled, tests
- [x] 6 candles table, backfill + cron sync, indicators read store first, coverage on strategy pages
- [x] Help Desk guide, AGENTS, build, tests, security scan

## 2026-10-22 (pm): indicators editable, wallet open links, chart labels, risk review
- [x] 1 Every indicator listed (Entry/Exit) and editable per strategy kind, server-validated; tests per parameter
- [x] 2 Connect dialog: "Open in <wallet>" deep links for every wallet; "Don't have it? Install"; Rabby: manual step + Copy link (no published Rabby link; Reown not added)
- [x] 3 Chart end-label collision (home collection chart + P&L + history)
- [x] 4A Risk review: real product rules, data-gap feeds, null symbol cap = stake, daily cap clamped to balance, TP vs fees, suggestion validator
- [x] 4 Paper/dry risk review for founder; Help Desk guide; build, tests, security scan

## 2026-10-23: founder batch (in priority order)
- [x] 1 Apply approved risk-review values to affa77c3 ($4 stake, $12 day, 2.5% mean distance, 25bp) via server save path + one audit event; Kraken-minimum warning on card and rule checks; 0.40% fee estimate; holder-limit box shows effective value
- [x] 2 Remove "A sell can never exceed..." wording; profit-first exits with min_profit_pct (0.3%), force-exit-at-max-hold option (off); tick-precision prices; tests
- [x] 3 trade_features table; "What's working" panel; history fed to risk review with deterministic suggestion (>=20 closed trades)
- [x] 4 Capacity-based open-position limit: minimum account balance, risk budget, optional max_open; remove hidden 4% ceiling; tests
- [x] 5 Asset groups (Crypto, Metals, Energy, Indices, Prediction markets) in the registry, venues per group, Kalshi green surface
- [x] 6 Kalshi venue: encrypted key panel, RSA-PSS signing, event contracts; legacy perps section retired Nov 10 without deleting stored data; Short backtests; tests
- [x] 7 Reown AppKit: REOWN_PROJECT_ID secret, Explorer API links, Rabby via WalletConnect if listed
- [x] 7a Re-enter REOWN_PROJECT_ID (the first one was wrong) and re-check Rabby in the Reown registry
- [x] 7b Add the Reown AppKit skill (reown-com/skills, appkit)

## 2026-10-23 (pm): Strategy menu as venue → category
- [x] Registry of venues × categories × strategies with availability per pair
- [x] Two-level menu (flyout on desktop, drill-down with Back on mobile), dots, 44px, 320px
- [x] /strategy/$venue/$category pages; "not on <exchange> yet" pages with link, nothing armable
- [x] Redirects from /strategy, /strategy/<old source>; in-app links, Help Desk guide, AGENTS
- [x] Tests (menu generation, every route renders, redirects, unavailable pages refuse to arm); build, tests, security scan

## 2026-10-24: build install failure
- [x] Package server returned 429 (rate limit) during install; retried, packages install and typecheck passes

## 2026-10-24: The Hedge Point strategy (paper by default)
- [x] Verify feeds: Kraken public Trades (aggressor side), Deribit book summary + ticker + index
- [x] 1m trade-flow bars table (30 days) + cron collection + forward backfill
- [x] Deribit dealer-gamma snapshots (BTC, ETH) with method metadata, walls, flip, neutral band
- [x] Pure engine: ATR/F/RV/spread, levels (Full, Flow-only), setups A/B, cancel rules, sizing, targets, stop-first paper candles, lifecycle
- [x] Settings catalogue + server validation + immutable numbered versions
- [x] Registry: the-hedge-point + the-hedge-point-flow under Kraken CLI/Crypto (live long-only) and Kalshi CLI/Crypto (paper only)
- [x] Desk pass: per-bar idempotent evaluation, lifecycle state, trade_features, rule-check explanations
- [x] Card: capability indicators, settings, lifecycle, backtest (Flow-only over stored bars; Full only with stored snapshots)
- [x] Tests (spec list), Help Desk guide, AGENTS, build, tests, security scan

## 2026-10-24 (pm): founder batch (in order)
- [x] 1 TEMP card live values: same marks/unrealised as Open Positions (1 min refresh), sub-dollar precision, lot-precision sizes, Open P&L, no placeholder row; check other trade cards
- [x] 2 Longest history backtests (Kraken OHLCVT, trades backfill to inception into 1m flow bars, progress), probability engine (walk-forward, Monte Carlo 5,000, kNN analogues, regimes), optional P(TP before SL) filter off by default
- [x] 3 Kalshi Event Edge: model, fee, slippage, spread cap, capped Kelly, calibration, stop note, settled backtest, scanner, comparison
- [ ] 3b Event Edge live orders: needs confirmCore integration + Kalshi order reconciliation and a holder-approved first live order
- [x] 4 Trading glossary (exact file), Glossary page, "?" tooltips, Help Desk; shared signals module (optional, off by default, unavailable when missing); integrity guards as blockers only
- [x] 5 Reown metadata URL and icons on https://tempagency.wtf; report domains

## 2026-10-24 (eve): urgent founder batch
- [x] 1 Stop-loss incident: reconcile filled native stops, sizing to free balance, backoff and alerts, tests
- [x] 2 Plan vs result table on Collection Performance (My Agents) and Employment Record, phone width
- [x] 3 Rabby iPhone `new Fe.EventEmitter`: events polyfill, injected Rabby detection, WebKit emulation tests
- [x] 4 Strategy button and venue-labelled controls use the selected venue colour
- [x] Full build, all tests, security scan

## 2026-10-24 (night): founder batch (in order, verify each)
- [x] 1a Revert Connect a Wallet dialog to the original "Open in your wallet app" list; injected Rabby/MetaMask row connects directly; no "this browser" panel, no saved-app layout
- [x] 1b WalletConnect "Missing or invalid. request() chainId: eip155:1": sign on a chain the session approved; SIWE chain = that chain; server accepts it; stub-wallet tests (mainnet-only, non-mainnet-only)
- [x] 2 Security: zero findings; revoke public/authenticated reads on flagged tables; serve via server functions
- [x] 3 Mandatory stop-loss on every strategy and trade (validation, native Kraken stop + QueryOrders confirm, alerts, Kalshi, Robinhood paper, paper backfill)
- [x] 4 Venue rules module + admin table (Kraken AssetPairs live, Kalshi market data, Robinhood when connected); strategies size through it
- [x] 3b Retired legacy perps order-path work; stored data preserved (Nov 10)
- [x] 4b Retired legacy perps venue listings (Nov 10)
- [x] 5 Employment Record: section per venue (balance, open positions, trade history) + TEMP Agent total, read times, venue colours, phone width

## 2026-10-25: founder batch (in order, verify each; ask before deciding)
- [x] 1 Saved iPhone app + Rabby: always pair over WalletConnect (rabby://wc?uri=), never Rabby's open-this-site link; approved chains line; tests
- [ ] 1b Real iPhone + real Rabby round trip: waits on publishing and the holder trying it from the saved app
- [x] 2 House stop 3.5% (3 armed + 4 unarmed house strategies backfilled, events logged); prediction markets have no stop; per-category rule sets; Category health agent (6-hourly, category pages + admin)
- [x] 2b Founder's own 5% stops (armed Re-entry affa77c3, My Kraken strategy): kept as holder-set; waits on the holder saying whether to move them to 3.5%
- [x] 3 Venue rules: live Kalshi series per category, Robinhood published fees (cited); Re-entry dry run on 3 venues
- [x] 4 Open Positions: live totals, only open trades, right card per instrument, units
- [x] 5 Plan vs result: "Stop loss"/"Take profit" labels; crossing lookup fix (paged candles)
- [x] 6 24-hour risk review: auto daily, latest only, countdown, Run now (override)
- [x] 7 Board: hide three texts; only future-expiry events on board and refusals
- [x] 8 The Floor wording; proposals go to in-app + email + push per Profile choice
- [x] 9 Floating notifications button (severity colours, badges, panel, Profile setting, feed)
- [x] 10 My Agent's Performance chart: owner history, one line per strategy, paper dashed / live solid
- [x] Build, tests, security scan, grants check

## 2026-10-26: founder content batch (in order, verify each)
- [x] 1 How it works desk order: Research, Research Desk II, Training, Copilot, The Floor
- [x] 2 "What the work actually is" replaced with the founder's paragraph
- [x] 3 Deleted "Risk Supervisor and the order flow" and "No leverage and no shorting"; code contradictions reported
- [x] 4 "Your TEMP trades in a sandbox." added; paragraph accuracy reported
- [x] 5 Risk paragraph deleted; Pause/Stop verified with tests (Robinhood cancel added); floating Kill switch; Help Desk question
- [x] 6 Glossary signals table hidden; formula comparison reported
- [x] 7 Badge "NOT FINANCIAL ADVICE"; "an AI" -> "an agent"
- [ ] 7b Founder decisions: stale "only your signature" desk copy, "no API key" paragraph, glossary formula consolidation

## 2026-10-27: founder batch (kill switch, venue cancels, review fixes)
- [x] 1 Kill switch as a circle above Help with a state dot (checked signed out at 320/390/1280)
- [x] 2 Stop cancels app orders at Kraken, Kalshi (event + perps) and Robinhood, per-venue live status, record + critical notice; stub-tested
- [ ] 2b Live venue cancel verification: never pressed Stop on the founder account; Kalshi and Robinhood live cancels untested (no Kalshi orders, no Robinhood key)
- [x] 3 Review fixes: refusal logged once per pair per day, My Desk minimum banner, reward:risk warning, holder fee tier (0.80%/0.40%), review data source (3 closed trades, -$1.14), rounding
- [ ] 3b Founder decisions: $4 stake below Kraken minimums; 3% target vs 3.5% stops (net 0.21:1 at the 0.80% tier); daily cap $12 to $4 suggestion left for the holder

## 2026-10-31: founder exit-config backtest (backtest only)
- [x] Current (3%/3.5%/3.5%, $4 and $6) vs proposed (7.5%/2%/2%, $6) on Re-entry, Pullback, Hedge Point flow; 24 rows saved as founder-review-2026-10-31-*; nothing applied
- [ ] Founder decision on exits/stake after reviewing the results

## 2026-10-31 (pm): profitability batch
- [x] 1 Exit and fee sweep (backtest only): 5,950 configurations, walk-forward picker, gate, PBO/DSR; rows `founder-sweep-2026-10-31-*`. None passed.
- [x] 2 "Back 2 the Future" panel on Kraken spot strategy pages (Apply live only on passing, paper for failing, versions + revert)
- [ ] 2b Signed-in screen check of the panel and chart: the minted test account has no linked wallet, so the app signs it out; needs the founder's session
- [x] 3 Backtest chart on the Strategies page (filters, ranges, venue colours, legend)
- [x] 4 Kill switch mid-run stop test per venue (Kraken real OpenOrders: 0 found; Kalshi and Robinhood not connected; desk loops tested)
- [ ] 4b Live cancel at Kalshi/Robinhood: waits on a stored key and an open order
- [ ] Build, tests, security scan, grants check

## Batch 2026-10-31 (founder: maker orders, editable strategies, accent, entry model)
- [x] 1. Kill switch last-moment gate inside each venue send + DB guard on "placed"; race test
- [x] 2a. Plumbing: post-only entry + cancel-after-N, native trailing, app stop, TP none, OCO planner (inert)
- [x] 2b. Founder answers: paper-only copy "Re-entry: limit + trail (paper)"; trail after +1R allowed (exception, alert on failure, AGENTS.md + "?" help); trail 3x ATR(14) on signal timeframe at placement; backtest final set on 4 strategies; never arm
- [x] 3. Hedge Point and Pullback fully editable
- [x] 4. Merge duplicate Re-entry / asset filter buttons
- [x] 5. Declutter strategy pages (signed-in 320/390 check blocked: wallet-only login)
- [x] 6. App-wide venue accent
- [x] 7. Entry-signal prediction model (spot: shadow; prediction markets: shadow, fails drawdown only)
- [x] 8. Entry-logic code audit
- [ ] Signed-in screenshots and 320/390px checks of strategy pages: blocked, wallet-only login cannot be minted for the founder from this sandbox

## 2026-11-01: founder batch, Playbook + paper tournament (founder answered Q1-Q6)
- [x] 1 Tables: paper account, candidates, trades, log, playbook entries/checks/signals (server writes, owner reads)
- [x] 2 Pure rules: allocation, stats, gate status, retirement (10 losers while net negative), challenger funding, book walk, Kalshi quarter Kelly, spot exit steps, Playbook conditions/match/recheck; tests
- [x] 3 Kalshi serving model (trained on the last 12 months, saved with weights and threshold)
- [x] 4 Tournament tick: real-trade limit fills, book-walk taker fills at the real fee tier, Kalshi best ask within depth, exits, retire + replace, weekly hourly retune, Playbook promotion; per-minute cron route; Pause/Stop does not halt paper
- [x] 5 Playbook: matching on every desk run (paper always, live as a proposal notice), daily re-check, nothing deleted, never touches live strategies
- [x] 6 Strategies page: Paper tournament dashboard + Playbook panel (search, filters, venue colours)
- [x] 7 Started on the founder's $10,000 paper account (11 candidates + $1,500 reserve); ticks ride the existing minute job
- [ ] 7b Continuous minute ticks on the published site: publish requested 2026-11-01; confirm ticks from the published site
- [x] 7c Live Playbook proposals: a Kraken match becomes a real proposal sized by the armed rule's caps, always holder-approved via confirmCore; panel lists the proposal and its Kraken order
- [ ] 7d First real live Playbook order: waits on an entry passing the full gate (Playbook is empty) and the founder approving a match
- [ ] 7d Signed-in screen check of the two panels: wallet-only login cannot be minted for the founder here
- [x] 8 Build, tests, security scan, grants check, report

## 2026-11-01 (pm): founder batch, stake $6, research agents, Kalshi opt-in, risk container, kill switch
- [x] 1 Live stake $4 -> $6 on armed Re-entry (v2) and paper copy de11ebf0 (v2); My Kraken strategy already $6; no other $4 stakes; BTC/ETH/SOL minimums clear; Go-live readiness re-read with no blockers
- [x] 2 "Research agents" everywhere; Re-entry1..5, Re-entry6; challengers and weekly picks continue the numbering
- [x] 3 Prediction-market opt-in (off by default); Kalshi research agent and prediction-market Playbook entries greyed out and not traded; founder's Kalshi agent paused, $2,500 kept
- [ ] 3b The pause reaches the every-minute tournament only after the site is published again (waits on a publish request)
- [x] 4 "Risk management and review" tab + editable Risk management container (live recalculation, reversible save, server checks)
- [ ] 4b Signed-in screen check of the container: wallet-only login cannot be minted for the founder here
- [x] 5 Kill switch button 30% smaller, dot + word inside, no outside bubble; 320/390/desktop checked, clear of Help
- [x] Build, tests (906), security scan, grants check

## 2026-11-01 (late): founder batch, landing, names, chart colours, public chart
- [x] 1 Sign-in lands on the signed-in home (My Agent's Performance first) unless a next/return path was given; Home Screen app starts there
- [x] 2 One strategy naming source (labels, "(armed)", duplicates shown once, research agents numbered); founder's duplicates renamed; Help Desk
- [x] 3 Chart lines in venue colours everywhere (Kraken purple, Robinhood yellow, Kalshi green, User data grey; dash/shade within a venue)
- [x] 4 Public home chart: collection lifetime total, live and paper apart, default All, server-side, refreshes every minute, small-holder rule
- [x] Build, tests, security scan, grants check, report
- [ ] Signed-in check of the founder's home, legends and risk dropdown (needs a founder session; not available here)
- [ ] Publish so the new public chart and names reach the live site (on request)

## 2026-11-01 (night): public chart is the NFT collection's secondary market
- [x] 1 Trading P&L (live and paper) removed from the public home; "agreed to be shown" logic and public fill ping removed
- [x] 2 OpenSea checked: Robinhood Chain supported, slug `tempagency`; stats, floor history and sale events endpoints confirmed in the docs
- [x] 3 Collection Performance built: stored snapshots, floor points and sales; floor/avg sale/volume/sales chart; headline numbers; ranges 24H-ALL; View on OpenSea
- [ ] 4 OpenSea key (`OPENSEA_API_KEY`) to be added by the founder in Project Settings -> Secrets; until then the chart says data is not connected
- [ ] 5 Publish so the 5-minute job starts reading OpenSea (on request)

## 2026-11-07: port of local Next.js fixes (paper first, no publish)
- [x] Item 10: tab renamed "Daily risk review & updates"; bubble update icon
- [x] Item 12: Current Market Conditions, NFA (4h, BTC/ETH/SOL, Kraken public, orange "market" notices, informational only)
- [ ] Item 1: autonomy root causes: build from the owner's summary; preserve armed live settings and audit scheduled runs
- [x] Item 2: per-agent editable intervals/pause, last run, next due and reason; shared holder lease across cron/browser/manual; existing minute job, no added cron
- [ ] Items 3, 5, 7: typed desks, 5x leverage cap, US perps geo gating. Owner chose to change the no-leverage rule; live leverage still needs a risk review and new live order paths, so paper first
- [ ] Items 8, 9: perps funding-trend (paper), three-stage strategy team
- [ ] Items 6, 11: suggestions and Trade paper / Go live / Reject decisions
- [ ] Paper demo of every item on preview, diff review, owner approves publish

## Approved 2026-11-07: suggestion-to-paper milestone
- [x] Persistent Trade paper / Reject for exact matched exit-percentage review suggestions; atomic reserve allocation, duplicate protection, no armed strategy edits
- [x] Show paper research results; Go live stays unavailable until three-stage research and full qualification exist (no new live switch)
- [x] 77 focused suggestion/risk-review/tournament/isolation tests pass; preview build OK; additive schema verified
- [ ] Signed-in suggestion-to-paper confirmation and results readback: minted requester session is redirected by verified-wallet gate; needs holder's wallet session in preview, no test trade placed
- [ ] Continue per-agent schedules, three-stage research and remaining typed desks after the first paper workflow
- [x] Continue 2026-11-07: durable per-TEMP timing and shared scheduled-run claims; live authority unchanged
- [x] Recorded paper-suggestion Research configuration / Fact-check fee checks / QC blockers, bound to exact configuration and day; not the complete strategy-generation team
- [ ] Complete Research → Fact-check → QC strategy generation, exact-config walk-forward/holdout/DSR/benchmarks, retry policy, and live qualification handoff; implementation remains unfinished
- [x] Exact Re-entry bounded historical replay, separated forward holdout and fee-adjusted cash/buy-and-hold evidence on recorded checks; missing history and unsupported settings block, unresolved positions flagged; 84 focused tests pass, build OK
- [ ] Full historical selector/DSR, three-stage generation with retries, other typed desks and live qualification handoff remain unfinished; authenticated readback still blocked by verified-wallet session
- [x] Continue 2026-11-07: bounded train-only Re-entry exit selector; declared hashed take-profit family, 12-month training / 3-month tests, censoring blocks comparison, forward holdout excluded. Daily 45-day history explicitly waits; no agent/strategy changes or live authority. Selection and isolation tests added.
- [ ] Publish only after separate owner approval; no real orders during implementation
- [x] Build sheet (Nov 10): v5 venue rule editors on Hire, QC qualification gate, dashboard header, notification routing, curved bubbles
## Approved 2026-11-10: Kraken-only perps and legacy section retirement
- [x] Centralize Kraken-only perps selection and validation; preserve wallet US/territory block and inactive live route
- [x] Remove old Kalshi Perps strategy section and related venue listings without deleting stored data
- [x] Record owner confirmation of existing QC thresholds without changing QC code
- [x] Full suite: 1,037 tests pass; preview compiles; no publish, deployment or orders
- [ ] Wallet-verified hands-on Hire/Live Trading check: requester session reaches the wallet gate, so no signed-in editor flow was verified

## BUILD SPEC v14 (approved preview only, source read in full)
- [ ] 1 Holder across ALL linked wallets, durable last-known counts, nonholder gates.
- [ ] 2 Atomic account close scoring: $5 net, +100, separate 20/day NY paper/live.
- [ ] 3 Account promotion +50 first rank, max250/account/agent, no tutorial/trade agent XP.
- [ ] 4 Work-quality rank lifecycle, Intern never trades, PAP/COP/FLR paper-only.
- [ ] 5 Atomic separate NFT-count paper/live slot pools; lower strategy limit wins.
- [ ] 6 Ownership watch, sold-agent reset, sell-down holds exits, zero liquidation queue/retry without preview execution, fresh rebuy $10k.
- [ ] 7 Wallet link history, transfer flags, per-agent paid records and staff pending review.
- [ ] 8 Independent Think Tank: public paper, every4h, 100 slots, weekly $10k/reset, first 9AM NY open designation, no forced-reset score, Admin history.
- [ ] 9 Account weekly paper/monthly live champions, all-time totals, permanent titles.
- [ ] 10 Recorded live unlock, Analyst+ override/pause, approval and current Analyst+; LIVE_ROUTE_ACTIVE=false.
- [ ] 11 Kalshi BYO design disabled, official MCP read-only, no new order wiring.
- [ ] 12 Exactly five strategy choices, conditional Upload/RSI/margin, account database save, retire per-TEMP strategy reads.
- [x] 13 Hire Option A, retire assignment style_rules reads/writes, Choose your strategy.
- [ ] 14 Public paper/live tutorial tabs, existing six-frame popup/progress, exact badges and copy audit.
- [ ] New data: private additive ledgers/counters/watch/history/bonuses/unlocks/champions/Think Tank storage and atomic writers.
- [ ] Tests for every rule; compile logs; public desktop/mobile tutorials; signed-in central flow without private venue requests.
- [ ] final-set-v13.md visuals unavailable: preserve existing style; do not claim exact wireframe matching.

### Verified v14 foundation slice
- [x] Full source read; lasting v14 rules replace older per-agent choice/Think Tank memory; Nov7 pending work untouched.
- [x] Private additive account ledgers, ownership snapshots, bonus/transfer reviews, unlock fields, champion storage, Think Tank run/designation/reset storage; atomic paper open/close/score and snapshot functions.
- [x] Durable last-known total connected to holder count. Common eligibility adapter blocks Intern paper entries and live setup/confirm; nonholder guards added to hire, training and main strategy saves.
- [x] Per-agent picker removed and legacy endpoints disabled; desk no longer reads assignment paper strategy fields; no legacy data deleted.
- [x] Builder five choices, conditional Upload/RSI/chain margin, validated account storage replacing device-only save.
- [x] Public six-step paper/live tutorials, exact badges, popup links, desktop1280/mobile390 access verified without page errors or horizontal overflow.
- [ ] Signed-in central flow blocked: draft example session did not reveal signed-in tutorial controls; protected holder flow still needs a wallet-verified session. No auth bypass.
- [ ] Runtime cutover still needed: automatic ownership watch coverage/rebuy, override UI, account-ledger execution/close integration, independent scheduled Think Tank, bonus-review decisions and champion reset/title UI. New storage/functions are not proof these flows run.
- [ ] Remaining copy/registry audit includes old venue strategy menu, glossary and legacy paper pages; no claim of app-wide completion.
- [x] Further slice: public account boards and Competition now read weekly paper/calendar-month live aggregates, desktop/mobile checked; anonymous shared-table grants revoked and verified.
- [x] Sold-agent career/module reset boundary and ownership watch added to training/countersign, with promotion bonus hooks and override-climb refusal; tested reset preserves unsold rank/history.
- [ ] Automatic watch cadence/rebuy recovery across every path and end-to-end promotion/zero transition remain unverified; legacy open trade accounting still awaits cutover.
- [x] Numeric/rank foundation suite now covers holder minimum, Intern override refusal, $5/+100/20 caps,50x5 promotion bonus, separate slots, reset/rebuy,100 research slots,4-hour constant,9AM DST, weekly10000 reset and paper-only placing-job classification.
- [x] Staff-only read-only Think Tank history and pending transfer/bonus lists added with server role recheck and audit. Review approval remains unfinished.
- [x] Latest verification:1053 tests across102 files pass; preview build OK; public tutorials and account boards1280/390 verified. No production publishing, authenticated exchange calls or orders.
- [ ] Database atomic writer concurrency/numeric integration tests and real wallet holder save/readback are still required before calling v14 complete.
