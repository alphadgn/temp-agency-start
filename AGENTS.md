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
- Kraken balances are read only through `src/lib/kraken-book.server.ts` (pure parsing in `src/domain/kraken-balance.ts`): one reader so every screen and the desk agree. That reader is shared across server instances through `kraken_book_cache` and the `claim_kraken_read` lease: only one instance calls Kraken's private API for a key at a time, so nonces arrive in order.
- `profiles.trading_state` is checked at execution time by every propose/place path via `src/lib/trading-state.server.ts`: the kill switch must land mid-run.
- Automatic placement calls `autoDecide` -> `confirmCore(via "auto")` in `approval.functions.ts`: one decision path for humans and the server.
- The wallet is the only login, and there is no sign-in page (`/auth` only redirects to `/?connect=1`). `src/lib/web3.tsx` discovers wallets with EIP-6963 (no connector library), connects, and has the holder sign an EIP-4361 message; `src/lib/siwe.server.ts` verifies it before minting a session for that address. Open the dialog from anywhere with `requestWalletDialog(next)` or a redirect to `connectHref(next)`. The signature proves control of the address only; ownership is read on-chain with `ownerOf`.
- A holder's TEMPs and their images are listed through `src/lib/alchemy.server.ts` (Alchemy NFT API, server secret `ALCHEMY_API_KEY`, never committed), falling back to the chain read when it is missing or fails. Hiring still verifies each TEMP on-chain with `ownersOf` in `src/lib/chain.server.ts`.
- Training is automatic: `trainingStep` in `src/domain/auto-training.ts` (pure) is run by `src/lib/training.server.ts` on hire, on every desk tick and from the cron. Promotion still goes through `evaluatePromotion` unchanged; training never loosens the gate.
- The MCP server (`src/lib/mcp/`) is read-only and authenticates with backend OAuth so RLS runs as the holder: assistants must never place, approve or cancel orders.
- Shared page artwork settings are stored in `artwork_settings` and may only be changed by a holder with a separate `user_roles` admin row: UI visibility alone does not authorize writes.
- `wallet_links` is written only by `src/lib/siwe.server.ts` after a verified, single-use (`consume_siwe_nonce`), site-bound signature; holders can only read their own links, so a wallet cannot be claimed from the browser.
- Paper trading exists and is the default: `src/lib/paper.server.ts` is the only paper execution path and must never import a venue order or credential module (guarded by `paper-guard.test.ts`); every `financial_result` carries `mode` and `venue`, and live books filter out `mode = "paper"`: paper and live must never mix.
- Venues implement `VenueAdapter` in `src/domain/venue.ts`; Robinhood calls go only through `src/lib/robinhood-api.server.ts` (direct signed API with the holder's stored key, or an operator worker/MCP when its env var is set): one transport switch, so a CLI or MCP plugs in without app changes.
- Open live Kraken and Robinhood orders are reconciled by `reconcileVenueOrdersFor` in `src/lib/reconcile-venues.server.ts`, run by the per-minute cron and the holder's button: fills never depend on someone pressing a button.
- Chart values are total P&L from `foldTotalLine` in `src/domain/performance.ts`, marked by `src/lib/marks.server.ts` from Kraken public data only: no price means the lot is excluded and flagged, never guessed.
- The home chart's public aggregate (`src/lib/performance.functions.ts`) is scoped only by `collectionFills` in `src/lib/collection-scope.server.ts` and folded by `aggregatePublicLine` in `src/domain/collection-performance.ts` (min 3 TEMPs / 2 holders, small buckets merged, masked counts), cached ~10s: one filter for every line, and no individual TEMP or holder can be identified.
- Venue and paper fills are written only through `recordFills` in `src/lib/fills.server.ts` as `fill` events, unique on (venue, tradeId), with FIFO realised USD from `src/domain/fills.ts`: a trade is never counted twice, and the chart plots only what the venue reported.
- AI risk reviews use `risk-review.functions.ts` and fail-closed `holderTempCount` (Alchemy, retried chain, complete cached map); only scrubbed own records are sent and suggestions only pre-fill the guarded strategy form.
- Robinhood desk decisions run only in `src/lib/robinhood-desk.server.ts` (same intent/adjudicate/caps/funds pipeline as Kraken, ending at confirmCore) and execution only in `src/lib/robinhood-execute.server.ts`; a TEMP posted to "both" picks the spot venue per decision with `chooseSpotVenue`: one path per venue, testable without a key.
- Spot floors come only from `spotFloorFor` in `src/domain/desk.ts` (strategy spot floor, scaled by the TEMP's calibration ratio): the prediction-market floor is a different unit and must never gate spot.
- Kraken allowlist additions require the holder's `addKrakenPairs` button; the desk uses the largest free cash quote and never widens the list. Venue selection uses `venueSelectedClass` and semantic tokens.

- When features or routes change, update `src/content/help-desk-guide.md` in the same change: the Help Desk must describe only the app that actually exists.
- Help Desk chat streams through a public server route with server-side scrubbing and an atomic private per-identity counter; never send holder records or secrets to the model.
