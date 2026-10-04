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

Robinhood implements the same `VenueAdapter` interface as Kraken (`src/domain/venue.ts`), against the official Robinhood Crypto Trading API (https://docs.robinhood.com/crypto/trading/, v1 endpoints, base `https://trading.robinhood.com`).

- Signing: `src/lib/robinhood-sign.server.ts`. Message `${apiKey}${timestamp}${path}${method}${body}`, Ed25519 with the holder's base64 private key, sent as `x-api-key`, `x-timestamp`, `x-signature`. A test reproduces the documented example signature.
- Client: `src/lib/robinhood-api.server.ts` (accounts, holdings, best bid/ask, place limit buy GTC, get order, cancel). Parsing is pure in `src/domain/robinhood.ts`.
- Credentials: the holder pastes API key + private key on Live trading > Robinhood. `saveRobinhoodKey` verifies with account + holdings before storing; the private key is encrypted with `TRADING_KEY_ENCRYPTION_KEY` in `robinhood_credentials` (service_role only). Disconnect deletes the row.
- Orders: `placeRobinhoodOrder` in `approval.functions.ts`, behind the same `confirmCore` gates as Kraken (kill switch, caps, re-price, funds). `client_order_id` = proposal id, so a retry is never a second order.
- Fills: every execution on the order becomes one `fill` event through `recordFills` (tradeId = order id + execution time, quantity and price, since Robinhood executions carry no id). Captured right after placement and by the per-minute schedule `/api/public/cron/reconcile-orders`.

### Worker / CLI / MCP transport (optional)

No official Robinhood CLI was found, so none is bundled. An operator can route every call through their own service instead of the direct API:

- `ROBINHOOD_AGENT_URL` (+ `ROBINHOOD_AGENT_TOKEN` as a bearer): the app POSTs `{url}/v1/request` with `{ method, path, body, auth }`, where `auth` is the signed header set for the holder's key (or null). The worker relays it and answers `{ status, json }`.
- `ROBINHOOD_MCP_URL` (+ `ROBINHOOD_AGENT_TOKEN`): JSON-RPC `tools/call` of tool `robinhood_request` with the same arguments; `result.structuredContent` must be `{ status, json }`.
- Neither set: direct signed HTTPS. The interface is covered by `src/lib/__tests__/robinhood.test.ts`.
