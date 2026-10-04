# Paper trading, Robinhood venue, and home page chart

This is a large change that reverses a standing project rule, so it is laid out here before building.

## 1. Paper trading returns (always labelled)

- Every TEMP trains in **PAPER** by default. **LIVE · real funds** stays opt-in behind the existing gates: mandate, caps, kill switch, approval / Automatic.
- A paper fill is priced at the real venue quote at decision time, through the same pricing path the live desk uses (Kraken ticker bid/ask, Polymarket CLOB price). It adds modelled fees (from `src/domain/fees.ts`) and slippage (the strategy's `slippage_points`).
- Paper fills go on the append-only record as `employment_events` of type `fill`, with payload `{ mode: "paper", venue, symbol, side: "buy", size, priceCents, feeCents, slippageCents }`. Live fills write the same shape with `mode: "live"`. Closes write the same way with `realisedUsd`.
- **Server guard:** a new `src/lib/paper.server.ts` is the only paper execution path. It never imports any venue order or credential module, and a test checks this. `confirmCore` and the venue adapters refuse with an error if they receive a proposal with `mode = 'paper'`.
- Paper never reads keys or touches a real account, so it works without a connected venue wherever a public quote exists.
- Rank and promotion logic stay unchanged: fills, paper or live, are not inputs to XP.
- Labels: wherever money is shown (dashboard, trades, proposals, performance, the TEMP page, the home chart), each amount carries a PAPER or LIVE · real funds badge.
- Rules updated: AGENTS.md, plus the project memory ("no practice money" is replaced by "paper exists, always labelled, never mixed with live"). You will need to edit the project knowledge text in Settings yourself, because I cannot change it.

## 2. Robinhood venue, built like Kraken but not connected

- **Database (migration):** a `robinhood_credentials` table that mirrors `kraken_credentials`: encrypted columns, server-only, same grants and access rules (no browser access). `assignments.venue` and `proposals.venue` accept `'robinhood'`.
- **Env vars** (read on the server only, all optional): `ROBINHOOD_CLI_BIN`, `ROBINHOOD_AGENT_URL`, `ROBINHOOD_AGENT_TOKEN`, `ROBINHOOD_MCP_URL`.
- **Adapter interface:** a new `src/domain/venue.ts` defines a shared `VenueAdapter` with `capability()`, `quote()`, `balance()`, `placeOrder()`, `orderStatus()`, `fills()`. Kraken gets a thin wrapper that implements it over the existing module, with no change in behaviour. `src/lib/robinhood.server.ts` implements it too: until an agent or MCP URL is configured and credentials exist, `capability()` returns "not connected" and every order call throws "Robinhood is not connected". Nothing is faked.
- **Paper on Robinhood:** no public quote source is configured, so Robinhood paper reports "unavailable: no quote source" and says so.
- **UI:** a `RobinhoodPanel` on Live trading with the same connect, verify and disconnect pattern as the Kraken panel. Connect is disabled with a "not configured on this server" note until the env vars exist. The current Robinhood "coming soon" page becomes a status page.
- **Reconciliation:** the adapter hooks into the existing reconcile loop as a no-op that returns "not connected".
- **README:** a "Robinhood venue" section listing the env vars, the adapter interface, and where the CLI, worker and MCP calls go.

## 3. Home page

- The 4 stat tiles move into the Roster section, below the roster cards, with a compact "+ Hire another" button under them that works the same as today.
- A "Collection performance" chart sits at the top, built in the same SVG style as `PnlChart`. It has step lines, a legend, a hover readout and a screen-reader table, and works at 390px wide. Lines:
  - Collection training: PAPER, dashed, muted.
  - Kraken: LIVE · real funds, solid purple.
  - Robinhood: LIVE · real funds, solid green, "not connected yet".
  - My agents: PAPER, dashed (signed in only).
  - My agents: LIVE · real funds, solid amber (signed in only).
- Lines with no data are listed in the legend as "no paper trades yet" or "no live trades yet", over a flat $0 baseline.
- **Data:** a public server function adds up `fill` and `close` events by mode and venue, caches the result for 10 seconds, and returns only timestamps, cumulative USD and counts. A separate signed-in server function returns the "My agents" lines for the caller only.
- **Refresh:** every 15s and on window focus, plus an instant refetch when the holder's own records change. An "Updated hh:mm:ss" line with a LIVE dot shows when the data is fresh. On failure the chart keeps the last good data and shows "Last updated ... retrying".
- Work log and "What is a TEMP?" stay as they are.

## Finish

Build check, security scan, a 390px signed-out screenshot of the home page, and a report of files, migrations, env vars and the point count of each line. Right now every line will have 0 points: there are no fills yet, paper or live.
