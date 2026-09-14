# Remove practice money, trade only with real funds

Today every TEMP has two books: a practice book with invented $10,000 and a real one. That split is the confusion. It goes away. After this change there is one book, and the money in it is whatever the holder actually has at the venue they chose.

## What the holder sees

- No Paper/Live choice anywhere: not on the Strategy page, not when arming, not when hiring, not on the dashboard, not in the trade popup.
- The dashboard shows one "Funds" panel with the real figures:
  - Kraken: the USD balance read from the connected Kraken account.
  - Prediction market: the USDC collateral read from Polymarket for the stored signing address.
  - If a venue is not connected, it says so plainly and links to the setup page. It never shows a zero in place of an unknown balance.
- The "Reset to $10,000" button disappears. There is nothing to reset.
- Arming a strategy is now a single deliberate action with a clear warning that it can spend real money.
- The trade popup has one confirm action ("Trade - real money") and cancel.

## Behaviour

- A proposal is only raised if the venue's real available balance covers the cost. Otherwise the run logs a refusal naming both numbers (available vs required), exactly as the funding refusal does today.
- Available = live venue balance minus the cost of the holder's own orders that are pending, approved or resting. Committed money is never counted twice.
- If a balance cannot be read (venue down, key rejected), the desk stands aside and logs the reason. It never assumes funds.
- Every existing safeguard is unchanged: approval is still required for every order, caps still apply, re-pricing before placement still applies, buy-only spot, no withdrawals or transfers.

## Technical notes

- `mode` becomes a constant `"live"`. Columns stay in the database (no migration, no data loss); every write sets `live` and every read stops branching. `trading_accounts` and `account_entries` stay in place as history but no longer gate anything.
- Delete `src/domain/paper-fill.ts` and its two call sites in `src/lib/approval.functions.ts` and `src/lib/reconcile.functions.ts`; those paths now only handle real venue fills.
- New `src/lib/funds.server.ts`: `readVenueFunds(supabase, userId, venue)` returning `{ connected, balanceUsd | null, committedUsd, availableUsd | null, reason }`, sourced from `balances()` in `kraken.server.ts` and `balanceAllowance()` in `clob.server.ts`, with the committed figure folded from open proposals.
- `checkFunds`/`readAccount` calls in `desk-run.server.ts`, `kraken-desk.server.ts` and `approval.functions.ts` switch to `readVenueFunds`. Reserve/release journal writes are removed from the order path.
- `account.functions.ts`: `readAccounts` is replaced by `readFunds` (per venue); `resetPaper` is deleted. `AccountsPanel` becomes `FundsPanel`.
- Strategy, hire, assignment, automation and proposal surfaces drop the mode selector and mode column; folds in `domain/dashboard.ts`, `domain/financial.ts` and `/trades` collapse to a single book.
- The L2 career desk keeps its ladder position but is labelled "Shadow Desk" in the UI so nothing reads as "paper trading". Stored values are untouched.

## Verification

- Typecheck, then a signed-in browser pass over dashboard, strategy, hire, proposals and trades confirming no Paper/Live wording remains and the Funds panel reports honestly with no venue connected.
