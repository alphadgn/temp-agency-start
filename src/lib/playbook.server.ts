import { STRATEGY_NAMES, strategyDisplayName } from "@/domain/strategy-names";
import type { Database, Json as DbJson } from "@/integrations/supabase/types";
// Required jsonb columns refuse null, so every stored value here is typed non-null.
type Json = NonNullable<DbJson>;
import { agentMayTrade, candidateStats, SPOT_STAKE_USD, CHALLENGER_BUDGET_USD, type CandidateStats } from "@/domain/paper-tournament";
import { conditionsFromTrades, matchConditions, nextStatus, recheckVerdict, type PlaybookConditions } from "@/domain/playbook";
import { monteCarlo } from "@/domain/probability";
import { playbookModeOf, playbookRoute, type PlaybookMode } from "@/domain/playbook-live";
import type { GateResult } from "@/domain/exit-sweep";
import { assetOfPair, TOURNAMENT_PAIRS, paperFees, type Db } from "@/lib/paper-market.server";
import { candidateSignals, enterKalshi, openSpotEntry, predictionMarketsOn, tournamentMarket, type CandidateConfig, type SpotConfig, type KalshiConfig, type TournamentCtx } from "@/lib/paper-tournament.server";

/**
 * PLAYBOOK: setups that passed the full gate, stored with their exact entry
 * conditions. Every desk run matches Active entries; a match is always taken
 * on paper and, for live, sent to the holder as a proposal notice: the holder
 * decides. Nothing here arms, edits or re-versions a strategy, touches an
 * open trade, or places a live order. Rows are never deleted.
 */

type CandRow = Database["public"]["Tables"]["paper_tournament_candidates"]["Row"];
type EntryRow = Database["public"]["Tables"]["playbook_entries"]["Row"];

const iso = (t: number) => new Date(t).toISOString();
const num = (v: unknown) => Number(v ?? NaN);
const KALSHI_ASSET: Record<string, string> = { KXBTCD: "BTC", KXETHD: "ETH", KXSOLD: "SOL" };
const assetOfTicker = (t: string) => KALSHI_ASSET[t.split("-")[0] ?? ""] ?? t;

/** A playbook candidate trades the entry's matches on paper, funded from the reserve. */
async function playbookCandidate(db: Db, userId: string, entry: EntryRow, config: CandidateConfig, stakeUsd: number, now: number): Promise<void> {
  const { data: acct } = await db.from("paper_accounts").select("reserve_usd").eq("user_id", userId).maybeSingle();
  const reserve = num(acct?.reserve_usd ?? 0);
  const budget = Math.max(0, Math.min(CHALLENGER_BUDGET_USD, reserve));
  const { error } = await db.from("paper_tournament_candidates").insert({
    user_id: userId, slot: `playbook:${entry.id}`, name: `Playbook: ${entry.name}`, strategy: entry.strategy, venue: entry.venue, category: entry.category, origin: "playbook",
    config: { ...config, conditions: entry.conditions } as unknown as Json, config_key: `playbook:${entry.id}`, source_ref: entry.id, initial_budget_usd: budget, budget_usd: budget, stake_usd: stakeUsd, started_at: iso(now), playbook_entry_id: entry.id,
  });
  if (error) { console.error("[playbook research agent]", error.message); return; }
  if (budget > 0) await db.from("paper_accounts").update({ reserve_usd: Math.round((reserve - budget) * 100) / 100 }).eq("user_id", userId);
  await db.from("paper_tournament_log").insert({ user_id: userId, kind: "allocated", detail: `Playbook entry ${entry.name}: $${budget.toFixed(2)} from the reserve for its paper matches`, data: { entryId: entry.id } as Json });
}

/** Add Playbook entries for a tournament candidate that passed the full gate: one per asset it traded. */
export async function promoteCandidate(db: Db, userId: string, c: CandRow, ev: { stats: CandidateStats; pLoss90: number | null; gate: GateResult | null }, now: number): Promise<number> {
  const cfg = c.config as unknown as CandidateConfig;
  const { data: trades } = await db.from("paper_tournament_trades").select("instrument,opened_at,closed_at,net_usd,features").eq("candidate_id", c.id).eq("status", "closed");
  const byAsset = new Map<string, { at: number; features: Record<string, number | null> }[]>();
  for (const t of trades ?? []) {
    const asset = c.venue === "kalshi" ? assetOfTicker(t.instrument) : assetOfPair(t.instrument);
    byAsset.set(asset, [...(byAsset.get(asset) ?? []), { at: Date.parse(t.opened_at ?? t.closed_at ?? iso(now)), features: (t.features ?? {}) as Record<string, number | null> }]);
  }
  let added = 0;
  for (const [asset, entries] of byAsset) {
    if (entries.length < 10) continue;
    const tf = cfg.type === "spot" ? cfg.signal.tf : null;
    const signal = cfg.type === "spot" ? `${c.strategy} (${tf}m)` : "Kalshi model";
    const conditions = conditionsFromTrades({ asset, venue: c.venue, timeframeMinutes: tf, signal, entries });
    const row = {
      user_id: userId, entry_key: `${c.strategy}|${c.config_key}|${asset}`, name: `${c.name} · ${asset}`, strategy: c.strategy, venue: c.venue, category: c.category, asset, timeframe_minutes: tf,
      source_kind: "tournament", source_ref: c.id, source_candidate_id: c.id, conditions: conditions as unknown as Json,
      exits: (cfg.type === "spot" ? { ...cfg.exit, cancelUnit: "minutes" } : { stop: "none (prediction market)", maxLoss: "premium plus fee", exit: "held to settlement" }) as unknown as Json,
      sizing: (cfg.type === "spot" ? { stakeUsd: num(c.stake_usd), onePerCoin: true } : { rule: "quarter Kelly, capped at $10 and at the best ask's depth" }) as Json,
      evidence: { source: "paper tournament (forward)", trades: ev.stats.trades, netUsd: ev.stats.netUsd, profitFactor: ev.stats.profitFactor, winRate: ev.stats.winRate, maxDrawdownUsd: ev.stats.maxDrawdownUsd, pLoss90: ev.pLoss90, gate: ev.gate, budgetUsd: num(c.initial_budget_usd), from: c.started_at, to: iso(now) } as unknown as Json,
      passed_at: iso(now),
    };
    const { data, error } = await db.from("playbook_entries").upsert(row, { onConflict: "user_id,entry_key", ignoreDuplicates: true }).select("*");
    if (error) throw new Error(error.message);
    const entry = data?.[0] as EntryRow | undefined;
    if (!entry) continue;
    added++;
    await playbookCandidate(db, userId, entry, cfg, num(c.stake_usd), now);
  }
  return added;
}

/**
 * Backtests and entry models that passed the full gate also enter the
 * Playbook (none have so far). Their conditions are the setup's own signal;
 * indicator ranges are learnt once they have forward paper trades.
 */
export async function promotePassingBacktests(db: Db, userId: string, now: number): Promise<number> {
  const { data } = await db.from("backtests").select("id,scope,kind,result->gate,result->passes,result->strategy,result->timeframeMinutes,result->config,result->out_of_sample").or("result->gate->>pass.eq.true,result->>passes.eq.true").limit(50);
  let added = 0;
  for (const r of (data ?? []) as unknown as { id: string; scope: string; kind: string; strategy?: string; timeframeMinutes?: number; config?: unknown; out_of_sample?: unknown; gate?: unknown }[]) {
    if (r.kind !== "strategy_compare" || !r.strategy || !r.config) continue;
    for (const p of TOURNAMENT_PAIRS) {
      const conditions: PlaybookConditions = { asset: p.asset, venue: "kraken", timeframeMinutes: r.timeframeMinutes ?? null, signal: `${r.strategy} (${r.timeframeMinutes}m)`, ranges: {}, hoursUtc: null, weekdaysUtc: null };
      const { error, data: made } = await db.from("playbook_entries").upsert({
        user_id: userId, entry_key: `backtest|${r.scope}|${p.asset}`, name: `${strategyDisplayName(r.strategy === "hedge" || r.strategy === "hedge-flow" ? STRATEGY_NAMES.hedgeFlow : r.strategy === "pullback" ? STRATEGY_NAMES.pullback : r.strategy === "reentry" ? STRATEGY_NAMES.reentry : r.strategy)} backtest ${r.scope.replace(/^founder-sweep-\d{4}-\d{2}-\d{2}-/, "")} · ${p.asset}`, strategy: r.strategy, venue: "kraken", category: "crypto", asset: p.asset,
        timeframe_minutes: r.timeframeMinutes ?? null, source_kind: "backtest", source_ref: r.scope, conditions: conditions as unknown as Json, exits: r.config as Json, sizing: { stakeUsd: SPOT_STAKE_USD, onePerCoin: true } as Json,
        evidence: { source: "out-of-sample backtest", outOfSample: r.out_of_sample, gate: r.gate } as Json, passed_at: iso(now),
      }, { onConflict: "user_id,entry_key", ignoreDuplicates: true }).select("id");
      if (!error && made && made.length > 0) added++;
    }
  }
  return added;
}

/** Daily re-check of every entry against its rolling forward paper results. Active -> Watch -> Removed; never deleted. */
export async function dailyPlaybookRecheck(db: Db, userId: string, now: number): Promise<{ checked: number; added: number }> {
  const added = await promotePassingBacktests(db, userId, now).catch(() => 0);
  const { data: entries } = await db.from("playbook_entries").select("*").eq("user_id", userId).neq("status", "removed");
  let checked = 0;
  for (const e of (entries ?? []) as EntryRow[]) {
    const { data: trades } = await db.from("paper_tournament_trades").select("opened_at,closed_at,net_usd").eq("playbook_entry_id", e.id).eq("status", "closed");
    const closed = (trades ?? []).map((t) => ({ openedAt: Date.parse(t.opened_at ?? t.closed_at!), closedAt: Date.parse(t.closed_at!), netUsd: num(t.net_usd) }));
    const stats = candidateStats(closed, CHALLENGER_BUDGET_USD, Date.parse(e.passed_at), now);
    const pLoss90 = closed.length >= 10 ? monteCarlo(closed.map((t) => ({ pair: e.id, openedAt: t.openedAt, closedAt: t.closedAt, pnlUsd: t.netUsd })), { startEquityUsd: CHALLENGER_BUDGET_USD, floorUsd: CHALLENGER_BUDGET_USD / 2, resamples: 2000, seed: 7 }).pLoss90 : null;
    const v = recheckVerdict({ trades: stats.trades, netUsd: stats.netUsd, profitFactor: stats.profitFactor, pLoss90 });
    const next = nextStatus({ status: e.status as "active" | "watch" | "removed", consecutiveFails: e.consecutive_fails }, v.verdict);
    await db.from("playbook_checks").insert({ user_id: userId, entry_id: e.id, at: iso(now), verdict: v.verdict, status_before: e.status, status_after: next.status, metrics: { ...stats, pLoss90 } as unknown as Json, reasons: v.reasons as Json });
    await db.from("playbook_entries").update({
      status: next.status, consecutive_fails: next.consecutiveFails, last_checked_at: iso(now),
      ...(next.changed ? { status_changed_at: iso(now), status_reason: v.reasons.join("; ") || "passed the re-check" } : {}),
    }).eq("id", e.id);
    if (next.changed && next.status === "removed") {
      await db.from("paper_tournament_candidates").update({ status: "retired", retired_at: iso(now), retired_reason: `Playbook entry removed: ${v.reasons.join("; ")}` }).eq("playbook_entry_id", e.id).eq("status", "running");
    }
    checked++;
  }
  return { checked, added };
}

/**
 * The live side of a match follows the holder's own mode. Paper: it stays
 * paper. Manual or Automatic: it is queued for the next desk run, which sizes
 * it with the armed strategy's rule for that coin through the normal live
 * path; Manual sends a proposal, Automatic places one order. The quick gates
 * here are read again by the desk run and again in confirmCore.
 */
async function liveDecision(db: Db, userId: string, entry: EntryRow): Promise<{ action: "queued" | "skipped"; detail: string; mode: PlaybookMode }> {
  const { readTradingControl } = await import("@/lib/trading-state.server");
  const { killSwitchActive } = await import("@/lib/admin.server");
  const [control, killed, profile] = await Promise.all([
    readTradingControl(userId),
    killSwitchActive(),
    db.from("profiles").select("live_enabled").eq("id", userId).maybeSingle(),
  ]);
  const route = playbookRoute(playbookModeOf({ liveEnabled: profile.data?.live_enabled === true, automatic: control.automatic }), entry.venue);
  if (route.live === "paper_only") return { action: "skipped", detail: route.detail, mode: route.mode };
  if (killed) return { action: "skipped", detail: "the live kill switch is on", mode: route.mode };
  if (control.state !== "running") return { action: "skipped", detail: `your trading is ${control.state}`, mode: route.mode };
  return {
    action: "queued",
    detail: route.live === "place"
      ? "queued for the next desk run; your mode is Automatic, so it places one order within your armed strategy's caps"
      : "queued for the next desk run; your mode is Manual, so it is sized within your armed strategy's caps and sent to you for approval",
    mode: route.mode,
  };
}

/** Every desk run: current conditions against each Active entry. */
export async function matchPlaybook(db: Db, userId: string, now = Date.now()): Promise<{ matched: number }> {
  const { data: entries } = await db.from("playbook_entries").select("*").eq("user_id", userId).eq("status", "active");
  if (!entries || entries.length === 0) return { matched: 0 };
  const fees = await paperFees(db, userId);
  const m = tournamentMarket(db, fees, now);
  const ctx: TournamentCtx = { db, userId, m, notes: [], fills: [] };
  let matched = 0;
  // Prediction-market entries stay greyed out (no paper or live match) until the holder opts in.
  const predictionOn = await predictionMarketsOn(db, userId);
  for (const e of entries as EntryRow[]) {
    if (!agentMayTrade(e.category, predictionOn)) continue;
    const { data: cand } = await db.from("paper_tournament_candidates").select("*").eq("playbook_entry_id", e.id).eq("status", "running").maybeSingle();
    if (!cand) continue;
    const c = cand as CandRow;
    const cfg = c.config as unknown as CandidateConfig;
    const conditions = e.conditions as unknown as PlaybookConditions;
    const record = async (signalAt: number, why: string[], features: Record<string, unknown>, tradeId: string | null, reason: string | null, _price: string) => {
      const live = await liveDecision(db, userId, e);
      await db.from("playbook_signals").upsert({ user_id: userId, entry_id: e.id, at: iso(now), signal_at: iso(signalAt), asset: e.asset, venue: e.venue, why: why as Json, conditions: features as Json, paper_trade_id: tradeId, paper_detail: tradeId ? "taken on paper" : `not taken on paper: ${reason}`, live_action: live.action, live_detail: live.detail, live_mode: live.mode }, { onConflict: "entry_id,signal_at,asset", ignoreDuplicates: true });
      await db.from("playbook_entries").update({ last_match_at: iso(now) }).eq("id", e.id);
      matched++;
    };
    if (cfg.type === "spot") {
      const pair = TOURNAMENT_PAIRS.find((p) => p.asset === e.asset)?.pair;
      if (!pair) continue;
      const st = (c.state ?? {}) as { lastSignalAt?: Record<string, number> };
      const seen = { ...(st.lastSignalAt ?? {}) };
      seen[pair] = Math.max(seen[pair] ?? 0, Date.parse(c.started_at));
      const sigs = await candidateSignals(m, cfg as SpotConfig, seen, [pair]);
      for (const s of sigs) {
        seen[pair] = Math.max(seen[pair] ?? 0, s.t);
        if (now - s.t > 15 * 60_000) continue;
        const r = matchConditions(conditions, { at: s.t, asset: e.asset, signalFired: true, features: s.features });
        if (!r.match) continue;
        const { playbookIdea } = await import("@/domain/trade-idea-adapters");
        const { recordTradeIdea } = await import("@/lib/trade-idea.server");
        await recordTradeIdea(playbookIdea({ userId, entryId: e.id, venue: e.venue, asset: e.asset,
          signalAt: iso(s.t), observedPrice: s.limit, why: r.why, conditions: s.features }), now);
        const opened = await openSpotEntry(ctx, c, cfg as SpotConfig, s, e.id);
        await record(s.t, r.why, s.features, opened.id, opened.reason, `${s.limit}`);
      }
      await db.from("paper_tournament_candidates").update({ state: { ...((c.state ?? {}) as Record<string, unknown>), lastSignalAt: seen } as Json }).eq("id", c.id);
    } else {
      let k = 0;
      await enterKalshi(ctx, c, cfg as KalshiConfig, {
        gate: async (x) => {
          if (x.asset !== e.asset) return { take: false, why: [] };
          const r = matchConditions(conditions, { at: x.at, asset: x.asset, signalFired: true, features: x.features });
          if (r.match) {
            const { playbookIdea } = await import("@/domain/trade-idea-adapters");
            const { recordTradeIdea } = await import("@/lib/trade-idea.server");
            await recordTradeIdea(playbookIdea({ userId, entryId: e.id, venue: e.venue, asset: x.ticker,
              signalAt: iso(x.at), observedPrice: null, why: r.why, conditions: x.features }), now);
          }
          return { take: r.match, why: r.why };
        },
        // One signal row per market: the millisecond offset keeps two tickers of one scan apart.
        onResult: async (x) => record(x.at + k++, [`${x.ticker}`, ...x.why], x.features, x.tradeId, x.reason, x.ticker),
      });
    }
  }
  return { matched };
}
