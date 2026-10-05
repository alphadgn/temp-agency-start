# Perfect Pullback strategy, exits engine, Robinhood parity

This is a large change and it amends a core rule ("buy-only spot" becomes "buy to open, sell only to close what the app opened"). It ships in four phases. Each one builds and passes its tests before the next starts.

## Phase 1: Strategy kinds and the Pullback evaluator (no selling yet)
- Strategies get a `kind`: `reentry` (all existing rows, backfilled) or `pullback`.
- The picker shows two groups. The Pullback card lists its parameters, and the unstated ones are labelled "our defaults, not from the video": 5m timeframe, R:R 2.0, stop buffer 0.1%, trim 33%, topping tail 2.0x, exit at target on, max hold 24h, BTC/ETH/SOL vs USDC on Kraken, plus `risk_per_trade_usd`.
- A new pure indicator module with tests: EMA, UTC-day VWAP, swing highs and lows, resistance ladder (swing highs, day high, prior session high, daily 20 MA, round numbers), trigger-candle wick retest, volume dry-up and return, and topping tail.
- A Pullback evaluator returns the three checklist items with measured values, the entry, the stop, the target and a risk-based size (fees included in R:R). It reuses the shared rule checker for caps, slippage, liquidity and exposure.
- The desk dispatches on the armed strategy's kind only. Rule-check lines show up on My Desk in the requested format.
- Data comes from Kraken public OHLC (1m, 5m, daily) and trades.

## Phase 2: Positions and the exits engine
- A new `positions` table, written only by the server and readable by the owner. It stores venue, mode, pair, opened quantity, remaining quantity, entry, stop, target, trail state, trims done, the protective order id, opened_at and status. One row is opened per filled buy.
- One pure exit decider (tested) handles stop hit, trail ratchet (never lowers), trim on breakout (skipped below the venue minimum), topping tail, target and max hold. A sell quantity is always capped at `remaining_quantity`.
- Kraken: a native stop-loss sell is placed after each fill and replaced (cancel and re-place) whenever the stop or size changes. Leftover orders are cancelled on exit. The sell path accepts only a position id, never a free symbol or amount.
- The per-minute reconcile cron runs the decider for every open position. It is idempotent (each exit is keyed by position and step) and records sell fills through `recordFills`, so realised P&L uses FIFO.
- The kill switch and paused/stopped states block entries only. Exits always run. "Stopped" still cancels open entry orders, but it keeps protective stops in place.
- Arming a Pullback strategy requires the auto-exit agreement checkbox, which is stored and checked on the server. Entries still follow Manual/Automatic.
- Paper mode runs the same decider against the same candles inside `paper.server.ts`, with no venue imports.
- My Desk and the Employment Record get an Open positions table: entry, current stop, target, trims done and unrealised P&L (shown as "unknown" when there is no price).

## Phase 3: Robinhood parity skeleton
- `VenueAdapter` gains `ohlc`, `placeSell`, `placeStop`, `cancelOrder` and `openOrders`. Kraken and Robinhood both implement every method.
- Robinhood methods that lack data or credentials return `{ configured: false, reason }` and refuse to trade. Spots for values to fill in later are marked `// ROBINHOOD-CONFIG:`.
- Robinhood uses the same desk dispatch, exit engine and rule checker.

## Phase 4: Docs, review, checks
- Help Desk guide and src/AGENTS.md: add the rule "sells only close or trim app-opened positions, capped at remaining quantity; exits are never blocked by the kill switch". The project knowledge text that says "buy-only" also needs your edit in project settings.
- A written live pathway review covering (a) to (f), delivered in chat.
- Build, all tests and the security scan.

## Technical notes
- The new tests cover: stop placement, ratchet never lowers, trim skipped below the minimum, topping tail detection, max-hold exit, kill switch allows exits, sells capped at the app-opened quantity, kind dispatch, and auto-exit agreement required to arm.
- The Kraken key will need "Cancel/close orders" permission for stop replacement. The UI will check this and warn.
- Assumption: "prior session" for crypto means the previous UTC day.
