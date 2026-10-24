## Help Desk maintenance
- Update `src/content/help-desk-guide.md` alongside changes to routes or features; describe only behavior that exists.
- The Help Desk streams through a public server route. Scrub messages server-side, use a private atomic per-identity rate limit, and never send holder records or secrets to the model.- Agency Settings (roster plan) persist in `agency_plans`, written only by `saveAgencyPlan` after `normalizePlan`; server code reads it via `loadRosterPlan`: no session-only settings, and autonomous authority can never be saved without an agreement.
- Every desk run, the cron and `confirmCore` read the plan with `loadRosterPlan` per call (never cached); `effectiveRole` decides who may trade and `soloInfoStep` handles Ask/Auto: a team role that does not trade can never place.
- `profiles.automatic` is the single truth for who signs orders. Turning it ON happens only in the `go_live` DB function (called by `goLive` in `src/lib/go-live.functions.ts` after `readGoLive` re-checks), which sets it and the plan's tradeAuthority in one transaction; `applyAuthority` is the only other writer and may only keep it on or turn it off. They can never disagree.
- Going live is one flow: `readGoLive` (pure blockers in `src/domain/go-live.ts`) then the service-role `go_live` / `go_paper` / `stop_live` functions. `setLiveTrading`, `setAutomatic`, `setAutomation` and `saveAgencyPlan` refuse to switch live, Automatic, the schedule or autonomous ON: so no setting is half-on.
- Research never replaces trading: `deskRunStep` always evaluates the armed strategy; Auto research runs alongside pricing at most every `RESEARCH_EVERY_MS`. Full work-record reads page with `fetchAllPages` (a 1,000-row cut once froze the planner).
- How many live positions may be open is decided by the account risk budget in `src/domain/risk-budget.ts` (`riskBudgetCheck`, run inside `evaluateSpotRule` by the desks and confirmCore, open worst cases from `openWorstCaseUsd`): free cash must cover the stake and equity minus every worst case must stay at or above the holder's minimum account balance. No hidden fixed drawdown ceiling on owner trades; `max_open_positions` is optional. Unknown equity fails closed.
- Venue colour-coding goes through `<VenueSurface venue>` / `venueSurfaceClass` (tokens redefined in `.venue-surface-*` for contrast) and `<VenueChip>` for rows in mixed containers: never hand-coded purple/yellow.
- With autoCountersign off, training writes `promotion_earned` (no rank change); only `countersignPromotion` or a later run with autoCountersign on writes `promotion_granted`, after re-checking `evaluatePromotion`.
- /signin and /signup pass an intent to `signInWithSiwe`, which refuses the wrong case before creating any account; signup profile fields are written only there.

## Admin console
- Staff roles live only in `user_roles` (`super_admin | admin | support`), checked server-side through `has_role` by `staffRoleOf` in `src/lib/admin.server.ts`; never on profiles, never from the client or localStorage.
- The founder is pinned by `FOUNDER_WALLET` in `src/domain/admin.ts` against the SIWE-verified linked wallet; super_admin is never grantable or revocable through the app, and a DB trigger protects the founder's row.
- Every function in `src/lib/admin.functions.ts` re-checks the role itself; a caller with no role gets "Not found". Support is read-only; controls are super_admin only and need a reason.
- Staff never place, approve or cancel trades, edit strategies, move funds, or see keys, secrets or full emails (`maskEmail`).
- Every admin action and every user-detail view is appended to `admin_audit` (server writes only, append-only trigger).
- The global kill switch (`app_controls.live_kill_switch`) is read fresh by `confirmCore` and `runDeskFor` and fails closed; it stops live placement only.

## Client write lockdown
- The browser may only read its own rows. Proposals, the employment record, assignments, schedules, strategies, profiles and snapshots are written only by server code with the service client after an explicit owner filter; the few holder-made record entries go through `appendHolderEvent`. Proposal token hashes are not column-readable by holders.

## Strategies and exits
- Strategies have a `kind` (`reentry` | `pullback` | `short` | `hedge_point`); the desk runs only the armed kind's evaluator (Kraken/Robinhood pass, `runPullbackPass`, `runShortPass`, `runHedgePointPass`). Pure parts: `indicators.ts`, `pullback.ts`, `short.ts`. Rule exits reach a position only via `ruleExitParamsOf`/`positionExitPlan` (levels recomputed from the real fill): one copy, so no exit column is dropped.
- `short` is PAPER ONLY: `short-desk.server.ts` opens shorts only through `paper.server.ts` (guarded by `short-guard.test.ts`), Go live is refused by `goLiveBlockers` (`paperOnly`), and a DB check refuses a live short position. Short fills carry `position: "short"` so FIFO never mixes them with long lots.
- Sells exist only to close or trim positions the app opened: `src/lib/positions.server.ts` is the only sell path, it takes a position row, caps every sell at `remaining_qty` (`capSellQty`, plus a DB trigger), and exit decisions come only from the pure `decideExit` in `src/domain/exits.ts`. Never short live on a spot venue, never sell holdings the app did not buy, never leverage spot.
- Exits never read the trading state: Pause/Stop and the kill switch block entries only, never protective exits. Arming a pullback strategy requires `auto_exit_agreed_at`, checked server-side in `setStrategyArmed`.
- Every venue implements `VenueExitAdapter` (`src/domain/venue.ts`); an unconfigured venue (Robinhood today, see `ROBINHOOD-CONFIG:` markers) returns `configured: false` and trades nothing.

## Pages and routing
- The browser reads the employment record only through `LedgerProvider` (paged, then incremental by `at`), and every row passes `toLedgerEvents` in `src/domain/ledger-rows.ts`: rows that are not payload-shaped events (venue fills) never reach a page.
- Strategy pages come from the registry in `src/domain/strategy-sources.ts` (`STRATEGY_VENUES` x `STRATEGY_CATEGORIES` x `STRATEGY_SOURCES`; a pair is available only when a strategy names it): both Strategy menu levels (`strategyMenu`), `/strategy/$venue/$category`, the `/strategy` and old one-segment redirects (`legacyStrategyPage`) and Help Desk paths all read it. Add a venue, category or strategy there, never a new route or menu item; link with `StrategyLink`. An unavailable pair renders no arm controls.
- Every route uses the router's default pending and error components (`src/components/RouteStates.tsx`): a broken page shows its error and Retry inside the shell, never a blank app.
- Candle reads go through `ohlcCandles` (store first via `readStoredCandles`, live fallback written back); the per-minute cron runs `syncCandles` and `extendCandlesFromTrades`: indicators are warm after a deploy and every reader sees the same candles.
- Phone pushes are sent only from `recordFills` after a fill insert wins (`notifyFillPush`, live Kraken only) and never throw; endpoints are limited to known push services (`isPushEndpoint`): one push per trade, no SSRF.

## Strategy settings, risk review, wallets, charts
- Every setting a strategy evaluator reads is listed in `src/domain/strategy-params.ts` (`REENTRY_PARAMS`, `PULLBACK_PARAMS`, `SHORT_PARAMS`) and saved only through `setStrategyParams` / `setPullbackSettings` / `setShortParams`, which re-validate against the kind's schema: a new evaluator input gets a catalogue entry and a schema field with today's value as the default, never a hard-coded constant.
- Spot caps: a blank per-coin cap is one trade's stake (`symbolCapUsd`); live, the daily cap is clamped by `effectiveDailyCapUsd`; a take-profit must clear `takeProfitShortfall` (save paths refuse, `evaluateSpotRule` fails it): so no default lets buys stack and no target loses to fees.
- The AI risk review is built only by `reviewFor` in `src/lib/risk-review.server.ts` (explicit owner filter on every read) from the facts in `src/domain/risk-review.ts`, and every suggestion passes `filterSuggestions` before display; only "holder choice" gets Apply.
- Phone wallet links live only in `src/domain/wallet-links.ts`, each with its documented source; the dialog never shows "Install" as the main action and never invents a link (Rabby's go.rabby.io open-dapp link is taken from its open-source app). Wallet-app links carry `?connect=injected&return=` so the wallet's browser starts the injected-provider sign-in itself; with an injected provider present the dialog uses it directly and never WalletConnect. Accepted SIWE hosts come only from `siweAllowedDomains`.
- Chart value labels go through `layoutEndLabels` (`src/domain/chart-labels.ts`): identical labels at one height draw once, and every y is a whole pixel.

## Kalshi, asset groups and backtests
- Leverage is allowed only on Kalshi perps after the holder's Go-live acknowledgment (`perpsAcknowledgments`), capped at 3x by `cappedLeverage`; spot venues stay unleveraged. Live perps orders stay blocked by `perpsGoLiveBlockers` until isolated margin per position exists without the app moving funds.
- Kalshi calls go only through `src/lib/kalshi-api.server.ts` (read-only today) signed by `src/lib/kalshi-sign.ts`; the key lives encrypted in `kalshi_credentials` (service role only) via `kalshi-credentials.server.ts` and is never returned or logged.
- Asset groups live only in `src/domain/asset-groups.ts`; they are the Strategy categories (`STRATEGY_CATEGORIES`), and every strategy names its `group`: add a group there, never in the menu.
- Backtests are simulations stored in `backtests` and shown with a BACKTEST label; their history uses `CB:*` candle keys that no live indicator reads. They never mix with real or paper records.

## The Hedge Point
- Pure engine in `src/domain/hedge-point.ts` (settings schema, lifecycle `stepBar`, entry/fill revalidation, sizing, `decideHedgeExit`), `order-flow.ts` and `dealer-gamma.ts`; Full and Order Flow Only are separate variants and nothing falls back from one to the other.
- Order flow comes only from `flow_bars` (Kraken public Trades with aggressor side, folded by trade id in `order-flow.server.ts`); never derive F or RV from OHLCV candles. Dealer gamma comes only from stored `dealer_gamma_snapshots` (`dealer-gamma.server.ts`, BTC/ETH); never substitute another underlying.
- Entries run only inside `runDeskFor` (the per-minute cron calls it with `tick: "hedge"`), so every live gate applies; `hedge_point_state` plus the `last_bar_at` compare-and-set makes duplicate workers no-ops. Live entries end at adjudicate and confirmCore, long only; the Kalshi listing is paper only and shorts need `shortsPermitted`.
- Settings are saved only via `hedge-point.functions.ts` as immutable `strategy_versions`; positions carry their entry version's plan (`kind: "hedge_exits"`), and exits never read the options feed.
