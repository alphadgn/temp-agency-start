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
- The home chart's public aggregate uses `collectionFills` and `aggregatePublicLine` (min 3 TEMPs / 2 holders, merged buckets, masked counts): never identify an individual TEMP or holder.
- Venue and paper fills are written only through `recordFills` in `src/lib/fills.server.ts` as `fill` events, unique on (venue, tradeId), with FIFO realised USD from `src/domain/fills.ts`: a trade is never counted twice, and the chart plots only what the venue reported.
- AI risk reviews use `risk-review.functions.ts` and fail-closed `holderTempCount` (Alchemy, retried chain, complete cached map); only scrubbed own records are sent and suggestions only pre-fill the guarded strategy form.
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
- The Category health agent (`src/lib/category-health.server.ts`, pure scoring in `src/domain/category-health.ts`) runs from the run-desks cron at most every 6 hours and only reads: it reports, never changes a strategy.
- In-app notifications are written only through `notify`/`notifyProposal` in `src/lib/notify.server.ts` (severity from `src/domain/notifications.ts`, unique per dedupe key); `notifications` and `notification_prefs` are server-only: one feed, never duplicated, never blocking a trade.
- The 24-hour risk review runs from the run-desks cron via `src/lib/risk-review-daily.server.ts`; the page shows only the newest review: one save path for automatic and override runs.
- The signed-in home chart is `myStrategyPerformance` (fills split per strategy by `attributeFills`); `reconcilePositions` values prediction-market positions only: spot positions are valued from the positions table with live marks.
- The paper tournament runs only through `src/lib/paper-tournament.server.ts` (pure rules in `src/domain/paper-tournament.ts`, signals in `src/domain/paper-signals.ts`, public market reads in `src/lib/paper-market.server.ts`) and keeps its own ledger (`paper_accounts`, `paper_tournament_*`), never employment events or `recordFills`; it never imports a venue order, credential or trading-state module (`paper-tournament-guard.test.ts`): paper can never touch live, and Pause/Stop halts live only.
- Tournament ticks ride the per-minute `reconcile-orders` cron via `tickAllTournaments` with a lease on `paper_accounts`: one minute schedule, no second polling job, no overlapping ticks.
- Playbook entries are created only from full-gate passes by `src/lib/playbook.server.ts` (pure matching and re-check in `src/domain/playbook.ts`), matched from the run-desks cron before the desks run; a live Kraken match is queued and proposed by `runPlaybookLivePass` (`src/lib/playbook-live.server.ts`, pure selection in `src/domain/playbook-live.ts`) through `runKrakenPass` with the armed rule's caps, ending at `confirmCore` and never `autoDecide`: an entry never arms, edits or re-versions a strategy or touches an open trade; tournament and Playbook rows are never deleted (DB triggers; a queued live signal is settled once).
- Kalshi model features are built only by `kalshiSample` in `src/domain/kalshi-model.ts`, for training and live scoring alike: a live decision reads exactly what the model was trained on.
