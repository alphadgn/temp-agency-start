<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

## Architecture rules
- Holder tutorials share one root-mounted carousel; holder-scoped server progress is informational only and never changes trading authority.
- TEMP paper-cycle choices are frozen assignment snapshots, updated through service-only `choose_temp_paper_strategy` under the holder lease and open-paper-cycle checks; live still uses the single holder-armed strategy and existing positions retain their exits.
- Live activation requires an append-only, wallet/venue-bound balance confirmation plus current ownership and fresh shared venue balance reads; confirmation never replaces execution-time funds checks or qualifies a suggestion.
- Review pre-paper opportunities preserve actual public observations, exact configuration hashes and explicitly pre-paper stage statuses; only matching unexpired records allow the paper decision, while post-paper qualification stays separate.
- Homepage trade summaries use `latestTradePerAgent` after paged owner reads; display limits never truncate performance history or change holdings.
- Paper suggestion research checks are immutable daily records bound to a canonical configuration hash; deterministic signal/fee checks never stand in for missing holdout, walk-forward or benchmark evidence and never grant live authority.
- Suggestion historical replay uses the exact Re-entry configuration through `runSweep`, with hashed bars/costs, declared bounded coverage, and a forward holdout starting at the first recorded config check; historical windows are descriptive only and censored positions block complete comparisons, so partial replay never qualifies live.
- Suggestion exit selection uses a declared hashed family with identical entries, complete calendar train/test windows and train-only ranking; censored trials block selection, forward holdout is excluded, and bounded daily reads never claim full-history or live qualification.
- Per-TEMP entry cadence is stored on active assignments and runs through `agent-schedule.server.ts` with one atomic holder lease shared by cron, manual and browser triggers; timing never grants live authority or delays protective exits.
- `src/` has its own `AGENTS.md`; read it before changing files there.
- Kraken balances are read only through `src/lib/kraken-book.server.ts` (pure parsing in `src/domain/kraken-balance.ts`): one reader so every screen and the desk agree. That reader is shared across server instances through `kraken_book_cache` and the `claim_kraken_read` lease: only one instance calls Kraken's private API for a key at a time, so nonces arrive in order.
- `profiles.trading_state` is checked at execution time by every propose/place path via `src/lib/trading-state.server.ts`: the kill switch must land mid-run.
- Automatic placement calls `autoDecide` -> `confirmCore(via "auto")` in `approval.functions.ts`: one decision path for humans and the server.
- Wallet-only login: `/auth` redirects to `/?connect=1`; `web3.tsx` finds EIP-6963 wallets and `siwe.server.ts` verifies EIP-4361 before a session. Use `requestWalletDialog(next)`/`connectHref(next)`. A signature proves the address, not NFT ownership: check `ownerOf`.
- TEMPs and images are listed via `src/lib/alchemy.server.ts` (server secret `ALCHEMY_API_KEY`), falling back to the chain read; hiring still verifies each TEMP on-chain with `ownersOf` in `src/lib/chain.server.ts`.
- Training is automatic: `trainingStep` in `src/domain/auto-training.ts` (pure) is run by `src/lib/training.server.ts` on hire, on every desk tick and from the cron. Promotion still goes through `evaluatePromotion` unchanged; training never loosens the gate.
- The MCP server (`src/lib/mcp/`) is read-only, using backend OAuth so RLS runs as the holder: assistants never place, approve or cancel orders.
- `artwork_settings` may only be changed by a holder with a `user_roles` admin row: UI visibility never authorizes writes.
- `wallet_links` is written only by `src/lib/siwe.server.ts` after a verified, single-use (`consume_siwe_nonce`), site-bound signature; holders can only read their own links, so a wallet cannot be claimed from the browser.
- Paper trading exists and is the default: `src/lib/paper.server.ts` is the only paper execution path and must never import a venue order or credential module (guarded by `paper-guard.test.ts`); every `financial_result` carries `mode` and `venue`, and live books filter out `mode = "paper"`: paper and live must never mix.
- Venues implement `VenueAdapter` in `src/domain/venue.ts`; Robinhood calls go only through `src/lib/robinhood-api.server.ts` (direct signed API with the holder's stored key, or an operator worker/MCP when its env var is set): one transport switch, so a CLI or MCP plugs in without app changes.
- Open live Kraken and Robinhood orders are reconciled by `reconcileVenueOrdersFor` in `src/lib/reconcile-venues.server.ts`, run by the per-minute cron and the holder's button: fills never depend on someone pressing a button.
- Chart values are total P&L from `foldTotalLine` (`src/domain/performance.ts`), marked by `src/lib/marks.server.ts` from Kraken public data: no price means the lot is excluded and flagged.
- The public home chart is the collection's secondary market only: `src/lib/opensea.server.ts` (server secret `OPENSEA_API_KEY`, run from the desk cron at most every 10 minutes) stores OpenSea data in server-only `collection_market_*`/`collection_floor_points` tables, served by `collectionMarket` with pure logic in `src/domain/secondary-market.ts`: holders' trading results are private and never appear publicly.
- Venue and paper fills are written only through `recordFills` in `src/lib/fills.server.ts` as `fill` events, unique on (venue, tradeId), with FIFO realised USD from `src/domain/fills.ts`: a trade is never counted twice, and the chart plots only what the venue reported.
- Robinhood desk decisions run only in `src/lib/robinhood-desk.server.ts` (same intent/adjudicate/caps/funds pipeline as Kraken, ending at confirmCore) and execution only in `src/lib/robinhood-execute.server.ts`; a TEMP posted to "both" picks the spot venue per decision with `chooseSpotVenue`: one path per venue, testable without a key.
- Spot floors come only from `spotFloorFor` in `src/domain/desk.ts` (strategy spot floor, scaled by the TEMP's calibration ratio): the prediction-market floor is a different unit and must never gate spot.
- Kraken allowlist additions require the holder's `addKrakenPairs` button; the desk uses the largest free cash quote and never widens the list. Venue selection uses `venueSelectedClass` and semantic tokens.
- Spot rule checks (entry side and RSI oversold entry included) run only through `evaluateSpotRule`/`governingSpotRule` in `src/domain/rule-check.ts`, shared by both desks and confirmCore: a field is enforced on every spot path or none. RSI entries reach the supervisor as a re-checked `rsiSignal`; RSI sells live only in `decideRuleExit` and only take profit after fees. Pullback forces dip, RSI off.
- Exactly one armed strategy per holder: a unique index plus the `arm_strategy` database function (service role only) arm one and disarm the rest atomically; no path falls back to a house default.
- Optional signals: formulas in `src/domain/market-signals.ts`, registry and checks in `src/domain/signals.ts`, live reads only in `src/lib/market-signals.server.ts`/`signals.server.ts`; every signal is off by default, an unreadable signal that is on blocks (fails closed), and guards only block entries: no strategy changes behaviour until a holder opts in.
- Backtests and the probability engine read the longest stored series through `candle_series` (`src/lib/probability.server.ts`) and only data closed before each decision: point-in-time or not at all.
- Exit comparisons and sweeps run only through the pure `exit-config-backtest.ts` / `exit-sweep.ts` (stop first on a shared bar, maker fills only through the limit, train-only picker, `profitabilityGate`), run offline by scripts into `backtests` `strategy_compare`: a sweep never touches a live strategy.
- Kalshi Event Edge (`src/domain/kalshi-event-edge.ts`, `src/lib/kalshi-event-edge.server.ts`) reads public Kalshi data only and has no order path; live orders must first go through confirmCore and Kalshi reconciliation like every venue.
- WalletConnect metadata uses the canonical https://tempagency.wtf; SIWE messages stay bound to the open host: the signature must match the site the holder is on.
- Browser builds resolve Node's `events` to the npm package through the `browserEvents` plugin in `vite.config.ts`: Vite otherwise ships an empty stub and WalletConnect pairing crashes on iPhone (`new EventEmitter`).
- Each trading category has one rule set in `src/domain/category-rules.ts` (stop policy, leverage, shorting, sizing, refused fields) and saves/arming check rules only against their own category via `categoryRulesProblem`: no category's values leak into another; prediction markets never carry a stop.
- In-app notifications are written only through `notify`/`notifyProposal` in `src/lib/notify.server.ts` (severity from `src/domain/notifications.ts`, unique per dedupe key); `notifications` and `notification_prefs` are server-only: one feed, never duplicated, never blocking a trade.
- Review adjustments start paper research only through `review-paper.functions.ts` and the atomic service-only `decide_review_suggestion` function: owner-scoped stored suggestions, exact matched exit percentages, reserve-funded independent candidates and append-only decisions prevent duplicates without touching armed strategies or live authority. New configurations discard old sweep evidence; unsupported adjustments fail closed.
- Live trading routes (Kraken, Robinhood, User-strategy wallet) are decided only by `evaluateLiveRoute` in `src/domain/live-route.ts` and recorded by `submitLiveRoute` into `live_trade_setups`; `LIVE_ROUTE_ACTIVE` keeps placement off until the owner activates it, so a check never places an order.
- Non-spot hire rules: `styleRulesProblem` (`style-rules.ts`) routes/caps only via `live-route.ts`, stored on `assignments.style_rules`: one source, never places.
- Suggestion QC before Trade paper: `qcQualification` in `prepareReviewOpportunity`: paper only.
