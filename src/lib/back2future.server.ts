import {
  PAPER_ONLY_REASON,
  applyBlockers,
  canApply,
  changeLines,
  configLabel,
  pickerScopeFor,
  reentryValuesFor,
  scopePrefixFor,
  type ChangeLine,
  type SweepStrategy,
} from "@/domain/back2future";
import type { SweepConfig } from "@/domain/exit-sweep";
import { spotIndicatorsOf, strategyRuleSchema, type StrategyRule } from "@/domain/strategy";

/** One swept configuration as the panel shows it. */
export interface SweepRowView {
  readonly id: string;
  readonly key: string;
  readonly label: string;
  readonly timeframeMinutes: number;
  readonly config: SweepConfig;
  readonly stakeUsd: number;
  readonly oos: {
    readonly netPnlUsd: number;
    readonly profitFactor: number | null;
    readonly winRate: number | null;
    readonly trades: number;
    readonly maxDrawdownUsd: number;
    readonly pLoss90: number | null;
    readonly positiveWindows: number;
    readonly windows: number;
  };
  readonly gate: { readonly pass: boolean; readonly reasons: readonly string[] };
  readonly blockers: readonly string[];
  readonly missedEntries: number;
}

export interface SweepPanel {
  readonly strategy: SweepStrategy;
  readonly available: boolean;
  readonly computedAt: string | null;
  readonly tested: number;
  readonly passing: number;
  readonly rows: readonly SweepRowView[];
  readonly currentPick: { readonly key: string; readonly label: string; readonly timeframeMinutes: number; readonly trainFrom: string; readonly trainNetUsd: number; readonly trainTrades: number; readonly id: string | null } | null;
  readonly picker: { readonly netPnlUsd: number; readonly profitFactor: number | null; readonly trades: number; readonly passes: boolean; readonly reasons: readonly string[] } | null;
}

interface StoredRow {
  id: string;
  computed_at: string;
  result: {
    key: string;
    label: string;
    timeframeMinutes: number;
    config: SweepConfig;
    out_of_sample: { netPnlUsd: number; profitFactor: number | null; winRate: number | null; trades: number; maxDrawdownUsd: number; pLoss90: number | null; positiveWindows: number; windows: number };
    gate: { pass: boolean; reasons: string[] };
    live_support: { ok: boolean; missing: string[] };
    counts: { missedEntries: number };
  };
  params: { costs?: { stakeUsd?: number } };
}

const cache = new Map<SweepStrategy, { at: number; rows: StoredRow[] }>();

async function sweepRows(strategy: SweepStrategy): Promise<StoredRow[]> {
  const hit = cache.get(strategy);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.rows;
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const out: StoredRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from("backtests")
      .select("id,computed_at,params,result")
      .eq("kind", "strategy_compare")
      .like("scope", `${scopePrefixFor(strategy)}%`)
      .order("id")
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as unknown as StoredRow[]));
    if (!data || data.length < 1000) break;
  }
  cache.set(strategy, { at: Date.now(), rows: out });
  return out;
}

function view(strategy: SweepStrategy, r: StoredRow): SweepRowView {
  const o = r.result.out_of_sample;
  return {
    id: r.id,
    key: r.result.key,
    label: configLabel(r.result.config, r.result.timeframeMinutes),
    timeframeMinutes: r.result.timeframeMinutes,
    config: r.result.config,
    stakeUsd: r.params.costs?.stakeUsd ?? 6,
    oos: { netPnlUsd: o.netPnlUsd, profitFactor: o.profitFactor, winRate: o.winRate, trades: o.trades, maxDrawdownUsd: o.maxDrawdownUsd, pLoss90: o.pLoss90, positiveWindows: o.positiveWindows, windows: o.windows },
    gate: { pass: r.result.gate.pass === true, reasons: r.result.gate.reasons ?? [] },
    blockers: applyBlockers(strategy, r.result.config, r.result.live_support?.missing ?? []),
    missedEntries: r.result.counts?.missedEntries ?? 0,
  };
}

/** The panel: every passing configuration, the best 40 by out-of-sample net, and the picker's current pick. */
export async function readSweepPanel(strategy: SweepStrategy): Promise<SweepPanel> {
  const rows = await sweepRows(strategy);
  if (rows.length === 0) return { strategy, available: false, computedAt: null, tested: 0, passing: 0, rows: [], currentPick: null, picker: null };
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const { data: pick } = await db.from("backtests").select("result").eq("kind", "strategy_compare").eq("scope", pickerScopeFor(strategy)).maybeSingle();
  const p = (pick?.result ?? null) as null | {
    current_pick: { key: string; timeframeMinutes: number; config: SweepConfig; trainFrom: string; trainNetUsd: number; trainTrades: number } | null;
    out_of_sample: { netPnlUsd: number; profitFactor: number | null; trades: number };
    gate: { pass: boolean; reasons: string[] };
  };
  const sorted = [...rows].sort((a, b) => b.result.out_of_sample.netPnlUsd - a.result.out_of_sample.netPnlUsd);
  const passing = sorted.filter((r) => r.result.gate.pass);
  const cur = p?.current_pick ?? null;
  const curRow = cur ? rows.find((r) => r.result.key === cur.key.split("|").at(-1) && r.result.timeframeMinutes === cur.timeframeMinutes) ?? null : null;
  const shown = [...passing, ...sorted.filter((r) => !r.result.gate.pass).slice(0, 40)];
  if (curRow && !shown.includes(curRow)) shown.push(curRow);
  return {
    strategy,
    available: true,
    computedAt: rows[0]!.computed_at,
    tested: rows.length,
    passing: passing.length,
    rows: shown.map((r) => view(strategy, r)),
    currentPick: cur ? { key: cur.key, label: configLabel(cur.config, cur.timeframeMinutes), timeframeMinutes: cur.timeframeMinutes, trainFrom: cur.trainFrom, trainNetUsd: cur.trainNetUsd, trainTrades: cur.trainTrades, id: curRow?.id ?? null } : null,
    picker: p ? { netPnlUsd: p.out_of_sample.netPnlUsd, profitFactor: p.out_of_sample.profitFactor, trades: p.out_of_sample.trades, passes: p.gate.pass, reasons: p.gate.reasons } : null,
  };
}

function rulesOf(params: unknown): StrategyRule[] {
  const rows = (params as { rules?: unknown } | null)?.rules;
  if (!Array.isArray(rows)) return [];
  return rows.map((r) => strategyRuleSchema.safeParse(r)).filter((x) => x.success).map((x) => x.data!);
}

async function loadSweepRow(id: string): Promise<{ strategy: SweepStrategy; row: StoredRow } | null> {
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const { data } = await db.from("backtests").select("id,computed_at,params,result,scope").eq("id", id).eq("kind", "strategy_compare").maybeSingle();
  if (!data) return null;
  const scope = (data as { scope: string }).scope;
  const strategy = (["reentry", "pullback", "hedge"] as const).find((s) => scope.startsWith(scopePrefixFor(s)));
  if (!strategy) return null;
  return { strategy, row: data as unknown as StoredRow };
}

/** What Apply would change on the holder's strategy, for the confirm dialog; refuses what cannot be applied. */
export async function previewApply(userId: string, backtestId: string, strategyId: string, mode: "live" | "paper"): Promise<{ ok: true; changes: ChangeLine[]; label: string } | { ok: false; reason: string }> {
  const prep = await prepare(userId, backtestId, strategyId, mode);
  if (!prep.ok) return prep;
  return { ok: true, changes: prep.changes, label: prep.label };
}

async function prepare(userId: string, backtestId: string, strategyId: string, mode: "live" | "paper") {
  const hit = await loadSweepRow(backtestId);
  if (!hit) return { ok: false as const, reason: "That backtest is not a Back 2 the Future configuration." };
  const { strategy, row } = hit;
  const v = view(strategy, row);
  const can = canApply(mode, v.gate.pass, v.blockers);
  if (!can.ok) return { ok: false as const, reason: can.reason! };
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const { data: target } = await db.from("strategies").select("id,name,kind,params,source,raw_csv,raw_text").eq("id", strategyId).eq("user_id", userId).maybeSingle();
  if (!target) return { ok: false as const, reason: "That strategy is not yours or no longer exists." };
  if (target.kind !== "reentry") return { ok: false as const, reason: "Only a Re-entry strategy takes these settings." };
  const category = (target.params as { category?: string } | null)?.category;
  if (category === "prediction") return { ok: false as const, reason: "Prediction markets are not part of the sweep." };
  if (mode === "live" && (target.params as { paper_only?: unknown } | null)?.paper_only) return { ok: false as const, reason: "This is a paper-only copy; it can never go live." };
  const rules = rulesOf(target.params);
  if (rules.length === 0) return { ok: false as const, reason: "This strategy has no rules to change." };
  // Venue rules: the stake must clear Kraken's minimum (with the fee buffer) for every asset today.
  const { krakenMinimumsFor } = await import("@/lib/kraken-minimums.server");
  const mins = await krakenMinimumsFor(userId, rules.map((r) => r.asset));
  const short = mins.filter((m) => m.minOrderUsd === null || v.stakeUsd < m.minOrderUsd);
  if (short.length > 0) {
    return { ok: false as const, reason: `Kraken's minimum blocks the $${v.stakeUsd} stake: ${short.map((m) => `${m.asset} ${m.minOrderUsd === null ? "unknown" : `$${m.minOrderUsd.toFixed(2)}`}`).join(", ")}.` };
  }
  const first = rules[0]!;
  const values = reentryValuesFor(v.config, v.timeframeMinutes, v.stakeUsd, first, spotIndicatorsOf(first).meanBars);
  return { ok: true as const, target, rules, values, view: v, label: v.label, changes: changeLines(first, v.config, v.timeframeMinutes, v.stakeUsd) };
}

async function nextVersion(strategyId: string) {
  const { latestStrategyVersions } = await import("@/lib/strategy-store.server");
  return latestStrategyVersions(strategyId);
}

async function appendVersion(userId: string, strategyId: string, params: unknown): Promise<number> {
  const { appendStrategyVersion } = await import("@/lib/strategy-store.server");
  return appendStrategyVersion(userId, strategyId, params);
}

/**
 * Apply a swept configuration. Live: changes the holder's own Re-entry
 * strategy through the one validated save, as a new version. Paper: saves a
 * paper-only copy (never live). Both are on the record and reversible.
 */
export async function applySweepConfig(userId: string, backtestId: string, strategyId: string, mode: "live" | "paper"): Promise<{ ok: true; strategyId: string; version: number } | { ok: false; reason: string }> {
  const prep = await prepare(userId, backtestId, strategyId, mode);
  if (!prep.ok) return prep;
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const { saveReentryValues } = await import("@/lib/strategy-store.server");
  const detail = `holder applied Back 2 the Future configuration (${mode === "live" ? "live" : "paper"}): ${prep.label}`;
  let id = prep.target.id;
  if (mode === "paper") {
    const { data: copy, error } = await db
      .from("strategies")
      .insert({
        user_id: userId,
        name: `${(await import("@/domain/strategy-names")).strategyDisplayName(prep.target.name)}: Back 2 the Future (paper)`.slice(0, 120),
        source: "csv",
        raw_csv: "",
        raw_text: `Paper-only copy of "${prep.target.name}" with the swept configuration ${prep.label} (backtest ${backtestId}).`,
        params: (await import("@/domain/analysis-filters")).withDefaultAnalysisFilters({
          ...((prep.target.params ?? {}) as Record<string, unknown>),
          paper_only: PAPER_ONLY_REASON,
          back2future: { backtestId, key: prep.view.key },
        }) as never,
        armed: false,
        mode: "live",
        kind: "reentry",
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    id = copy.id;
  } else {
    const { latest } = await nextVersion(id);
    // The first change keeps the settings it replaces as version 1, so Revert has something to go back to.
    if (!latest) await appendVersion(userId, id, prep.target.params);
  }
  const saved = await saveReentryValues(userId, id, prep.values, detail);
  if (!saved.ok) {
    if (mode === "paper") await db.from("strategies").delete().eq("id", id).eq("user_id", userId);
    return saved;
  }
  const { data: after } = await db.from("strategies").select("params").eq("id", id).eq("user_id", userId).single();
  const version = await appendVersion(userId, id, after?.params);
  return { ok: true, strategyId: id, version };
}

/** Revert to the previous version: the old settings come back through validation, as a new version on the record. */
export async function revertStrategy(userId: string, strategyId: string): Promise<{ ok: true; version: number } | { ok: false; reason: string }> {
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const { data: target } = await db.from("strategies").select("id,name,kind,params").eq("id", strategyId).eq("user_id", userId).maybeSingle();
  if (!target) return { ok: false, reason: "That strategy is not yours or no longer exists." };
  if (target.kind !== "reentry") return { ok: false, reason: "Only Re-entry versions can be reverted here." };
  const { latest, previous } = await nextVersion(strategyId);
  if (!latest || !previous) return { ok: false, reason: "There is no earlier version to go back to." };
  const rules = rulesOf(previous.params);
  if (rules.length === 0) return { ok: false, reason: "The earlier version has no valid rules." };
  const { categoryRulesProblem, categoryOfStrategy } = await import("@/domain/category-rules");
  const problem = categoryRulesProblem(categoryOfStrategy(target.kind, previous.params), rules);
  if (problem) return { ok: false, reason: problem };
  const restored = { ...((previous.params ?? {}) as Record<string, unknown>), rules };
  // A paper-only copy stays paper-only whatever the version says.
  const paperOnly = (target.params as { paper_only?: unknown } | null)?.paper_only;
  if (paperOnly) (restored as Record<string, unknown>)["paper_only"] = paperOnly;
  const { error } = await db.from("strategies").update({ params: restored as never }).eq("id", strategyId).eq("user_id", userId);
  if (error) throw new Error(error.message);
  const before = rulesOf(target.params)[0];
  const after = rules[0]!;
  const changes: Record<string, { from: (number | string | null)[]; to: (number | string | null)[] }> = {};
  for (const k of ["max_stake_usd", "stop_loss_pct", "trailing_stop_pct", "take_profit_pct", "candle_interval_minutes", "mean_lookback_hours"] as const) {
    const f = (before?.[k] ?? null) as number | null, t = (after[k] ?? null) as number | null;
    if (f !== t) changes[k] = { from: [f], to: [t] };
  }
  const { appendStrategyUpdated } = await import("@/lib/strategy-store.server");
  await appendStrategyUpdated(userId, strategyId, target.name, changes, `holder reverted to version ${previous.version}`);
  const version = await appendVersion(userId, strategyId, restored);
  return { ok: true, version };
}

/** The holder's Re-entry strategies the panel can apply to, with their version counts. */
export async function applyTargets(userId: string): Promise<{ id: string; name: string; label: string; armed: boolean; paperOnly: boolean; versions: number }[]> {
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const { data } = await db.from("strategies").select("id,name,armed,params,kind").eq("user_id", userId).eq("kind", "reentry").order("created_at", { ascending: false });
  const rows = (data ?? []).filter((r) => ((r.params as { category?: string } | null)?.category ?? "crypto") === "crypto");
  const ids = rows.map((r) => r.id);
  const counts = new Map<string, number>();
  if (ids.length > 0) {
    const { data: v } = await db.from("strategy_versions").select("strategy_id,version").in("strategy_id", ids);
    for (const x of v ?? []) counts.set(x.strategy_id, Math.max(counts.get(x.strategy_id) ?? 0, x.version));
  }
  const { strategyDisplayName, strategyFingerprint, uniqueStrategyOptions } = await import("@/domain/strategy-names");
  // One naming source: the same strategy saved twice is offered once; "(armed)" marks the armed one.
  return uniqueStrategyOptions(rows.map((r) => ({ id: r.id, name: r.name, armed: r.armed, fingerprint: strategyFingerprint(r.kind, r.params) }))).map((o) => {
    const r = rows.find((x) => x.id === o.id)!;
    return { id: r.id, name: strategyDisplayName(r.name), label: o.label, armed: r.armed, paperOnly: Boolean((r.params as { paper_only?: unknown } | null)?.paper_only), versions: counts.get(r.id) ?? 0 };
  });
}
