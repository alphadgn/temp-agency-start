# Port of local Next.js fixes into TEMP Agency: assessment and step order

Nothing is built, published or traded by this plan. The CHANGES.md and STRATEGY_REVIEW.md files were not attached here. This assessment uses the 12-item summary only, so each item needs those files before it gets built.

## 1. Blocking conflict to decide first

This project's standing rules say **no leverage, no shorting, buy-only spot**, and live shorting is forbidden (shorting is paper only). Items 3 (margin, futures, perps and options desks), 5 (5x leverage), 8 (perps funding) and 11 ("Go live" with leverage 1 to 5) contradict those rules. Two ways forward:
- **A (recommended):** port these desks, leverage and perps as **paper only**. "Go live" stays disabled for anything other than buy-only spot.
- **B:** the owner formally changes the rule. That would need its own risk review, plus live order paths with liquidation and funding handling that don't exist yet.

## 2. What already exists

| # | Feature | Status | Notes |
|---|---|---|---|
| 1 | Agents run on their own | Exists | A pg_cron job calls `/api/public/cron/run-desks` every minute, plus the training and tournament ticks. Round 1's root causes need checking against this code. |
| 2 | Per-agent editable schedules | Missing | There is one global cadence. Needs a per-agent schedule table and an editor, run by the existing minute cron. |
| 3 | Five typed desks | Partial | Category rules (spot, prediction, perps/futures fields) exist in `category-rules.ts`. There are no margin or options desks. |
| 4 | Robinhood and Kalshi adapters | Exists | Robinhood: live path through `robinhood-api.server.ts`. Kalshi: paper only, public data. |
| 5 | 5x leverage cap | Conflict | Current cap is effectively 1x (see section 1). |
| 6 | Suggestions on strategy pages and review | Partial | `StrategySourcePage`, `WhatsWorkingPanel`, `risk-review` |
| 7 | US perps gating by geo | Missing | No geo-header handling yet |
| 8 | Perps funding-trend | Partial | Funding fields exist in the tournament and entry features; this strategy doesn't |
| 9 | Three-stage strategy team | Partial | Walk-forward, holdout, deflated Sharpe (`exit-sweep.ts`) and the profitability gate exist. The Research, Fact-check and QC loop with up to 3 tries is missing. |
| 10 | Tab rename and update icon | Partial | "Daily risk review" exists |
| 11 | Suggestion decisions | Partial | Trade paper fits the tournament. Go live must route through `confirmCore` and the gates. |
| 12 | Market Conditions every 4h, orange notice | Missing | Kraken public OHLC, RSI and the notify feed already exist |

## 3. Migration risks
- **Stack:** Next.js and a Render worker map to TanStack server functions plus cron-called routes under `/api/public/cron/*`. There are no long-running workers; each tick must be short and idempotent.
- **Scheduling:** pg_cron can call app routes as often as every minute. The 4-hour and 24-hour jobs should be gated inside the existing minute cron by "last run" rows, not new long jobs.
- **Cron targets production:** the existing jobs call the published URL. Unpublished code doesn't run on a schedule, so the preview demo needs manual "run now" buttons, or a separate paper-only job pointed at the preview URL.
- **Data:** new tables with RLS and grants (schedules, suggestions, research cycles, market conditions). Keep the ledger append-only; career and profit stay separate.
- **Live off by default:** every new path uses `paper.server.ts`. Go live goes through `confirmCore`, the kill switch, caps and Automatic opt-in. No signature bypass.
- **Geo:** the published site (Cloudflare) can read the `cf-ipcountry` header; the preview and SSR may not have it. Fallback: the owner's declared residence; unknown shows a notice. VPNs make this advisory only, not compliance.
- **Wording:** no profit claims. Show evidence strength, "NFA" labels, and no em dashes.

## 4. Safest way to import
- **No GitHub repository is connected.** Only Lovable's internal git remotes exist. GitHub sync would create a new empty repository and can't link the local build, and merging a Next.js tree would break the TanStack project.
- **Recommended:** incremental prompts, one item per batch, each with tests, build, security scan and a paper-mode preview demo, followed by a diff review. Publish only with the owner's separate approval.

### Proposed order
1. Owner decides between section 1's options A and B, and attaches CHANGES.md and STRATEGY_REVIEW.md.
2. Item 1: compare Round 1's root causes against the current cron. Fix gaps only.
3. Items 10 and 12: rename, update icon, Market Conditions with the orange notice (informational only).
4. Item 2: per-agent schedules.
5. Items 5, 3 and 7: leverage cap constant (paper only under option A), the typed desks, perps geo gating.
6. Items 8 and 9: perps funding-trend (paper), three-stage team.
7. Items 6 and 11: suggestions and the decision flow.
8. Run every item end to end in paper on the preview, review the diff, then the owner decides on publishing.

## Technical details
- New modules follow AGENTS.md: pure logic in `src/domain/*`, server reads in `src/lib/*.server.ts`, and notifications only through `notify`.
- Market Conditions: `src/domain/market-conditions.ts` (pure) and `src/lib/market-conditions.server.ts`, with a new `market_conditions` notification severity styled orange through a semantic token.
- Geo: read the header in a server function, store `declared_residence` on profiles, keep the territory list in config.
