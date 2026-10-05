## Help Desk maintenance
- Update `src/content/help-desk-guide.md` alongside changes to routes or features; describe only behavior that exists.
- The Help Desk streams through a public server route. Scrub messages server-side, use a private atomic per-identity rate limit, and never send holder records or secrets to the model.- Agency Settings (roster plan) persist in `agency_plans`, written only by `saveAgencyPlan` after `normalizePlan`; server code reads it via `loadRosterPlan`: no session-only settings, and autonomous authority can never be saved without an agreement.
- Every desk run, the cron and `confirmCore` read the plan with `loadRosterPlan` per call (never cached); `effectiveRole` decides who may trade and `soloInfoStep` handles Ask/Auto: a team role that does not trade can never place.
- `profiles.automatic` is the single truth for who signs orders; `applyAuthority` in `src/lib/authority.server.ts` is the only writer and updates both it and the plan's tradeAuthority: they can never disagree.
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
- Strategies have a `kind` (`reentry` | `pullback`); the desk runs only the armed strategy's evaluator (`runKrakenPass`/`runRobinhoodPass` for reentry, `runPullbackPass` for pullback). Pullback indicators and the checklist are pure in `src/domain/indicators.ts` and `src/domain/pullback.ts`.
- Sells exist only to close or trim positions the app opened: `src/lib/positions.server.ts` is the only sell path, it takes a position row, caps every sell at `remaining_qty` (`capSellQty`, plus a DB trigger), and exit decisions come only from the pure `decideExit` in `src/domain/exits.ts`. Never short, never sell holdings the app did not buy, never leverage.
- Exits never read the trading state: Pause/Stop and the kill switch block entries only, never protective exits. Arming a pullback strategy requires `auto_exit_agreed_at`, checked server-side in `setStrategyArmed`.
- Every venue implements `VenueExitAdapter` (`src/domain/venue.ts`); an unconfigured venue (Robinhood today, see `ROBINHOOD-CONFIG:` markers) returns `configured: false` and trades nothing.
