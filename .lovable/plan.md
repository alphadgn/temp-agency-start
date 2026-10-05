# Agency Settings in real trading, sign-up/sign-in pages, Help Desk minimize, real Decide buttons

## One conflict to confirm first
Item 5 asks that "realised P&L feed rank/promotion". The project's first rule is **career and money never mix: profit never contributes to XP or rank**. The plan keeps that rule: a filled trade counts as completed work (units of work, decision coverage, drawdown vs mandate, turnover vs mandate, exactly as `evaluatePromotion` already measures), but the dollar result never moves rank. P&L still shows on the TEMP's record and charts. If you really want profit to affect rank, say so and I will change that one point.

## 1. Help Desk minimize
- Move chat state (messages, in-flight stream, scroll position, open/minimized) into a `HelpDeskProvider` mounted in `__root` above the outlet, so it survives page changes.
- Header gets a "–" button (aria-label "Minimize Help Desk") left of the X. Minimize hides the panel; the stream keeps running.
- Unread dot on the floating portrait when an answer finishes while minimized.
- X closes and clears; asks to confirm when there is more than one message. A full reload clears it.

## 2. Agency Settings drive real decisions
Every run reads the plan fresh with `loadRosterPlan(userId)` (no cache) in: `runDeskFor` (cron and the holder's button), the Kraken desk, the Robinhood desk, `confirmCore` / `autoDecide`, and training promotion.

- **Roles:** new pure `effectiveRole(plan, tempId, rank)` in `src/domain/plan.ts`. Solo: every assigned TEMP trades. Team: only `copilot` / `floor` / `auto`-that-reaches-a-trading-desk may propose or place; research, research_ii and training log their work and never reach adjudication. Each `decision` / `proposed` event payload records `role` and `authority`.
- **Ask / Auto:** solo agent that needs research calls `mayLeaveDeskForResearch` with open positions plus resting orders counted as open. Ask: logs an `awaiting_holder` stand-aside, shows an in-app notice on My Desk, and emails if notices are on. Auto: leaves only when the book is flat, logs it, returns next run. Never leaves with an open position. Uses existing event types; adds one only if the allow-list lacks a fitting one.
- **One source of truth for order signing:** `profiles.automatic` stays the stored switch. `tradeAuthority` in the plan becomes derived from it on read, and saving either control writes both in one server step. Turning on Automatic or Autonomous requires the same agreement checkbox (stamps `authorityAgreedAt`). Live orders still require `live_enabled`; caps, allowlists and buy-only checks are untouched.
- **Promotions:** `autoCountersign` on applies an earned promotion automatically; off leaves it waiting for the holder's countersign (existing countersign event).
- **My Desk:** each TEMP row shows role and authority in effect, and the plan reason if it did not trade last run.
- Tests: role filter (solo/team, each role), Ask vs Auto, never-leave-with-position, Automatic/autonomous sync, auto-countersign on/off.

## 3. `/signup`
- Form: optional display name, optional notification email, then Connect wallet, then sign SIWE.
- Server: the existing `signInWithSiwe` creates the account and links the wallet. A new optional `profile` input is written in that same server step (email to `approval_email`, unverified flag). User id always comes from the verified session, never the client.
- Wallet already linked: "This wallet already has an account" with "Sign in instead".
- DB: add `profiles.display_name` and `profiles.approval_email_verified` (boolean, default false). Same pattern as today: own-row select, writes only via server functions, anon nothing.
- Links from the signed-out wallet dialog and the header.

## 4. `/signin`
- Dedicated page with states: connecting, waiting for signature, verifying, signed in, wallet not linked (link to /signup), wrong network, user rejected. Single-use nonce via `consume_siwe_nonce`. `next=` through `safeNext`.
- `requestWalletDialog` / `connectHref` and the menu guard can route here.
- Test: `getAgencyPlan` returns the saved plan for the signed-in user.

## 5. Real Decide buttons
- Rows call `confirmOwnProposal` / `rejectOwnProposal` (the same `confirmCore` as email links). Approve places on the proposal's venue, or the paper book when the mode is paper.
- States shown: pending, approved, placing, placed/resting, filled, cancelled, with realtime updates on the row (subscribe to own `proposals` rows).
- Each row shows what approving does: venue, pair/market, size, limit, fee estimate from `src/domain/fees.ts`. After the decision: outcome and the refusal reason (cap reached, pair not allowed, live off, Kraken lockout, stale price).
- Decline asks for an optional reason and logs `rejected`.
- Fills already go through `recordFills`; confirm every venue path does. Double-click safe: button disables while pending, and the server's state check makes replays no-ops.

## Also
- Update the Help Desk guide, AGENTS.md rule for the plan as a server input, roadmap.
- Build, all tests, security scan, and a report of which paths read the plan and anything not wired.

## Technical notes
- Files: `src/lib/desk-run.server.ts`, `kraken-desk.server.ts`, `robinhood-desk.server.ts`, `approval.functions.ts`, `training.server.ts`, `trading.functions.ts`, `agency-plan.functions.ts`, `src/domain/plan.ts`, `siwe.server.ts`/`siwe.functions.ts`, `wallet-slots.ts`, new `src/routes/signup.tsx`, `src/routes/signin.tsx`, `src/lib/help-desk-context.tsx`, `HelpDesk.tsx`, `ProposalsSection.tsx`, `__root.tsx`.
- Signed-in screens still can't be clicked through by me (wallet-only login); I'll test server logic directly and verify public pages in the browser.
