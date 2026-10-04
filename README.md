# Temp Agency Blank Slate

Create a blank project named the tempAgency and leave it blank. I will build it later

This project was built with [Lovable](https://lovable.dev).

**Live app**: https://temp-agency-start.lovable.app

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/60340ce7-be6d-4c5a-a682-85e559b063d5).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```

## Paper and live trading

Every TEMP trains on **PAPER** by default: fills are simulated at the real Kraken public quote with modelled slippage and fees, written to the record with `mode: "paper"`, and never touch a real account. **LIVE · real funds** is opt-in on Live trading (`profiles.live_enabled`, server-written) and still passes every live gate. The only paper path is `src/lib/paper.server.ts`; a test forbids it from importing any venue order or credential module, and `confirmCore` refuses any non-live proposal. Polymarket has no paper path yet.

## Robinhood venue

Robinhood implements the same `VenueAdapter` interface as Kraken (`src/domain/venue.ts`: `capability`, `quote`, `balance`, `placeOrder`, `orderStatus`, `fills`).

- Adapter: `src/lib/robinhood.server.ts`. Each method is the plug-in point for the CLI worker or MCP call. Until configured, `capability()` reports "not connected" and every order call throws "Robinhood is not connected".
- Credentials: `robinhood_credentials` (mirrors `kraken_credentials`; encrypted with `TRADING_KEY_ENCRYPTION_KEY`, service_role only).
- Env vars (server only, optional): `ROBINHOOD_CLI_BIN`, `ROBINHOOD_AGENT_URL`, `ROBINHOOD_AGENT_TOKEN`, `ROBINHOOD_MCP_URL`. The CLI cannot run in the edge runtime, so it must sit behind `ROBINHOOD_AGENT_URL`.
- UI: `src/components/RobinhoodPanel.tsx` on Live trading and the Robinhood page. Server functions: `src/lib/venues.functions.ts`.
- Reconciliation hook: `reconcileRobinhood()` (no-op until connected).
- Paper on Robinhood is unavailable until a public quote source is added.
