# Architecture and implementation audit: TEMP Agency

Audit only. Nothing was changed. Evidence is from source and read-only database queries on 2026-12-13. No test was run and no venue was called, so "functional" means "implemented in code", not runtime-certified.

## 1. Executive summary

Readiness: paper is running; live is not ready for either venue; uploads of historical results do not exist; the swarm is a rule pipeline, not five reasoning agents.

- Paper: runs on real data (1,056 filled proposals, 337 tournament trades) across two ledgers; a third (V14) is unused.
- Kraken live: key onboarding, signing, reconcile and exits exist, but every live Kraken entry is refused in code. No Kraken MCP or CLI exists; a `KRAKEN_MCP_URL` secret is set and nothing reads it.
- Robinhood live: OAuth to the hosted Trading MCP exists, the order panel is mounted nowhere, 0 connections and 0 orders are stored.
- 15-Step Safety Gate: 0 decisions and 0 saved configurations stored. It has never judged a live order.
- Twice-daily scan: exists in code (London 07:50, New York 09:20 local), but its storage tables were never created and 32 of 63 cycles are stuck "running".
- No P0 (an open path to an unauthorised live order) was found. The P1 items block any live trial.

## 2. Capability matrix

F functional, P partial, M missing, W miswired.

| Capability | Status | Evidence | Runtime check still needed |
|---|---|---|---|
| A. Paper scheduling | F | `cron/run-desks.ts`, `agent-schedule.server.ts`, `claim_desk_run`; tournament ticks from `cron/reconcile-orders.ts` | Lease expiry under two workers |
| A. Fees, spread, slippage | P | `paper.server.ts` ask plus bps; exits fixed 10 bps (`positions.server.ts`); tournament walks the book | Compare to venue fee tier |
| A. Partial fills | P | Legacy fills full size; tournament fills whole stake | - |
| A. Data freshness | P | Closed bars only; 15 min signal age; depth stamped with local time | Stale feed test |
| A. Isolated ledger | P | `positions.mode`, `paper_accounts`; `account_trades` has 0 rows | Cash conservation check |
| A. Restart, reconcile | P | `checked_through` persisted; legacy writes are separate steps | Failure injection |
| B. Kraken onboarding | F | `kraken-credentials.server.ts`, AES-GCM, RLS on, no browser grants (queried) | Scope probe with a real key |
| B. Kraken entries | W | `confirmCore` reaches `live-sections.ts:299` "Kraken is locked" | - |
| B. Kraken exits, reconcile | P | `kraken-exits.server.ts`, `reconcile-venues.server.ts`; partial fills wait for full fill before a stop | Real fill |
| B. Kraken MCP/CLI | M | Direct signed REST only | - |
| B. Robinhood direct crypto | P | `robinhood-api.server.ts` to `confirmCore`; exits are stubs (`robinhood-exits.server.ts`) | Real key |
| B. Robinhood hosted MCP OAuth | F | `robinhood-mcp-auth.server.ts`, PKCE, encrypted tokens | Real sign-in; tool names are pattern-matched, not confirmed |
| B. Robinhood MCP orders | W | `robinhood-mcp-equity.server.ts` skips `confirmCore`; funds read from crypto key; no fill reconcile; panel unmounted | All of it |
| B. Kill switch | P | `trading-state.server.ts`; Stop cancels, Pause does not; exits keep running | Stop during a send |
| C. Rule upload (CSV/XLSX) | F | `strategy.functions.ts` `saveStrategy`, saved unarmed | - |
| C. Historical results upload | M | Schema is rules only (`domain/strategy.ts`) | - |
| C. Walk-forward, holdout | W | QC needs 12 months; `suggestion-history.server.ts` supplies 45 days, so it can never pass | - |
| C. Versioning | P | `strategy_versions` immutable; RSI and signal filters bypass it | - |
| D. Researcher | F | `market-conditions.server.ts`, 20 pairs, no directive needed; 1,982 packets | Feed freshness |
| D. Fact Checker | P | `scan-pipeline.ts` recomputes the same inputs; `independent: null` | - |
| D. QC, Chief, Advisor | P | Deterministic steps; only the relay Chief calls a model (xAI); Advisor is external | - |
| D. Two daily scans | W | `bell-scans.ts` via the 5 min desk cron; migration 0067 not applied | Slot timing |
| Canonical trade idea | M | Six shapes: `proposals`, `Intent`, packets, `playbook_signals`, tournament candidates, `live_trade_setups` | - |
| App MCP server | F | Read tools plus admin-only directive status; no order tool | - |

## 3. Data flow today

```text
 5 min desk cron ---> desks ------------------> Intent -> adjudicate -> proposal
   |                    ^                                                 |
   +-> bell scan (2/day)|  1 min cron -> tournament (own ledger)          v
   |    Researcher>Check>QC>Chief (rules)  -> packets, offerings X   confirmCore
   +-> 4h market scan                                                15-step gate
 4/day Chief relay -> xAI reply -> directives outbox                      |
 CSV rules -> strategies -> arm_strategy -----> desks          paper.server | venue
 Robinhood MCP equity order -> own gate copy -> Robinhood  (bypasses confirmCore)
 X = tables missing in database
```

## 4. Defects

P0: none found.

P1 (block live):
1. Safety gate reads fail open: `safety-gate.server.ts` ignores query errors on exposure and daily loss and counts only open positions, so two approvals can both pass.
2. Robinhood MCP equity path does not use `confirmCore`, accepts sells while its table allows only buys (a sell can reach the broker and fail to record), and has no fill or cancel confirmation.
3. Partially filled Kraken buys hold exposure with no stop until fully filled.
4. Orders with an unknown send result are never rediscovered (cron reads only placed/resting).
5. Bell scan storage missing: `think_tank_offerings`, `learning_records`, `persona_benchmark_evidence` do not exist; migration history is broken at 0059, 0065 to 0067 pending.
6. Failed or stuck scan slots never retry (`think-tank-cycle.server.ts:78`).
7. V14 `v14_close_trade` never returns cash; unsafe to cut over.
8. Paper qualification cannot complete (45 days supplied, 12 months required).
9. Backtest settings and Playbook entries can reach live under existing Automatic authority without forward paper proof.

P2: reject link acts on page load (mail scanners can reject); relay accepts its token in the URL; two SECURITY DEFINER trigger functions are callable by anonymous role; Automatic stored in two places (`profiles.automatic`, `unified_trading_configs.execution_mode`); paper guard test checks only top-level imports; stale balance fallback counts as fresh; tournament lease can be released by an expired worker.

## 5. Docs versus code

- "One paper execution path": there are two, plus unused V14.
- "Pause cancels": only Stop cancels.
- "Every order passes confirmCore": Robinhood MCP equity and protective exits do not.
- "Approval links are HMAC and never act on GET": random hashed tokens; reject acts on load.
- "Four reports a day" is retired in docs but the 4/day schedule is the only one that exists.
- "No paper money" in project knowledge is superseded by memory (paper is default).

## 6. Target architecture

```text
 Sources: desk rules | uploaded history | swarm scan | playbook/tournament
                 \        |         |        /
                  v       v         v       v
              trade_ideas (one typed, persisted contract)
                          |
             validation stage (evidence, freshness, QC)
                          |
          one risk and authority engine (confirmCore + gate)
                 /                         \
        paper executor              live router (per venue adapter)
                 \                         /
                  one journal (fills, gate decisions)
```

`trade_ideas`: id; source_type; source_ref; venue; instrument; direction; strategy_id and version; timeframe; order_type; entry price or range; stop; targets; risk_reward; sizing inputs; evidence (source, timestamp, indicator, value, timeframe, calculation); fee and slippage assumptions; confidence with stated meaning; validation results; invalidation; expires_at; state (candidate, incomplete, rejected, validated, proposed, expired, executed); content_hash; supersedes_id. Unique on (source_type, instrument, direction, strategy version, content_hash, window) so a repeat scan updates instead of duplicating. Append-only state events. Ideas never carry authority.

Stages: candidate, validated, paper qualified, out-of-sample, live review (holder), capped live trial, monitoring and demotion. Enforced in one place; win rate alone never passes (`profitabilityGate` already requires more).

Limits: xAI quota belongs to the xAI account; Lovable AI to the workspace; Kraken and Robinhood rate limits to each venue account. ChatGPT is not used by the app.

## 7. Roadmap

Phase 0, repair (no behaviour change): fix migration history, apply 0067, close stuck cycles, revoke anonymous execute, reject needs a click. Accept: tables exist, a bell slot files an offering. Files: `drizzle/migrations`, `reject/$token.tsx`, `relay-mcp.server.ts`.

Phase 1, risk engine hardening: gate fails closed on read errors, counts pending entries, atomic reservation, re-read before send, unknown-send recovery, stop on partial fill. Accept: tests for each; gate decision row per order. Files: `safety-gate.server.ts`, `approval.functions.ts`, `positions.server.ts`, `cron/reconcile-orders.ts`.

Phase 2, canonical trade idea: table, type, adapters from desks, scans and Playbook; dedup tests. Files: new `domain/trade-idea.ts`, migration, `desk-run.server.ts`, `market-conditions.server.ts`, `playbook.server.ts`.

Phase 3, scans: own twice-daily schedule with configurable windows and timezone, run ledger, retry, missed-run catch-up, alert; real disconfirming Fact Checker; per-reading provenance and staleness rejection; expiry recorded. Files: new cron route, `think-tank-cycle.server.ts`, `scan-pipeline.ts`, `researcher-packet.ts`, `bell-offering.server.ts`.

Phase 4, paper: one ledger decision (finish V14 or retire it), partial fills, tier fees on exits, fenced leases. Files: `paper.server.ts`, `paper-tournament.server.ts`, V14 migration.

Phase 5, uploaded history: trade or bar file import with timezone, symbol, duplicate and outlier checks, provenance hash, walk-forward on full history; fix the 45 day reader; staged gate. Files: new `history-import` domain and server files, `suggestion-history.server.ts`, `back2future.server.ts`.

Phase 6, venues: separate Kraken and Robinhood onboarding screens; Robinhood MCP through `confirmCore` with its own balances, reconcile and exits; Kraken unlock or MCP decision; capped live trial. Files: `live-sections.ts`, `robinhood-mcp-equity.server.ts`, `reconcile-venues.server.ts`, `robinhood-exits.server.ts`, `LiveTradingScreen.tsx`.

Phase 7, navigation: regroup existing screens into Command Center, Workforce, Strategy Lab, Market Intelligence, Execution and Accounts, Risk and Governance; Automatic and kill switch owned by Risk; no redesign. Files: `lib/sections.ts`, `TopNav`, `TradingControl.tsx`.

Each phase: unit tests for the rule, the existing kill switch, paper guard, short guard and gate suites, then a signed-in check.

## 8. Decisions needed, in order

1. Approve Phase 0 repairs.
2. Keep the bell times (London 07:50, New York 09:20) or name two windows and a timezone; keep or retire the 4/day relay and 4h scan.
3. Paper ledger: finish V14 or keep the current two.
4. Upload format: trade list, price bars, or both.
5. Kraken: stay on direct API or move to an MCP (then what `KRAKEN_MCP_URL` points to), and when to unlock.
6. Robinhood: sign in through the hosted authorisation screen when Phase 6 starts; equities, crypto or both.
7. Live trial caps (per trade, daily, total).
