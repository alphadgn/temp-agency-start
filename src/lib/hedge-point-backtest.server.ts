import { DEFAULT_TAKER_RATE } from "@/domain/fees";
import { hedgeDefaults, type HedgeParams } from "@/domain/hedge-point";
import { simulateHedge, summarizeHedge, BACKTEST_EQUITY_USD, type GammaPoint, type HedgeBacktestSummary } from "@/domain/hedge-point-backtest";
import { dealerFeedCurrency } from "@/domain/dealer-gamma";

/**
 * The Hedge Point BACKTEST, stored in `backtests` apart from every real and
 * paper record. Order-Flow-Only runs over the 1-minute aggressor bars we
 * stored from Kraken public Trades. Full mode runs only over bars where a
 * point-in-time dealer-gamma snapshot WE stored was in force; otherwise it
 * reports insufficient data and is never reconstructed. Recomputed when
 * older than 6 hours. Never a claim of profitability.
 */

const STALE_MS = 6 * 3_600_000;
const WINDOW_MS = 30 * 86_400_000;

async function db() {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

function hashParams(v: unknown): string {
  const s = JSON.stringify(v);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

export interface StoredHedgeBacktest {
  readonly summary: HedgeBacktestSummary;
  readonly computedAt: string;
  readonly dataNote: string;
  readonly insufficient: boolean;
}

export async function hedgeBacktestFor(variant: "full" | "flow", params?: HedgeParams, now = Date.now()): Promise<StoredHedgeBacktest> {
  const p = params ?? hedgeDefaults(variant, "kraken");
  const kind = variant === "full" ? "hedge_point_full" : "hedge_point_flow";
  const scope = `kraken:${p.assets.join(",")}/${p.quote}:1m`;
  const params_hash = hashParams({ ...p, version: 0 });
  const d = await db();
  const { data: cached } = await d.from("backtests").select("*").eq("kind", kind).eq("scope", scope).eq("params_hash", params_hash).maybeSingle();
  if (cached && now - Date.parse(cached.computed_at) < STALE_MS) {
    const r = cached.result as unknown as { summary: HedgeBacktestSummary; dataNote: string; insufficient: boolean };
    return { summary: r.summary, computedAt: cached.computed_at, dataNote: r.dataNote, insufficient: r.insufficient };
  }
  const { readFlowBars } = await import("@/lib/order-flow.server");
  const { dealerGammaHistory } = await import("@/lib/dealer-gamma.server");
  const runs: { pair: string; bars: Awaited<ReturnType<typeof readFlowBars>>; result: ReturnType<typeof simulateHedge> }[] = [];
  const notes: string[] = [];
  let insufficient = false;
  for (const asset of p.assets) {
    const pair = `${asset === "BTC" ? "XBT" : asset}/${p.quote}`;
    const bars = await readFlowBars(pair, now - WINDOW_MS, now);
    const withTrades = bars.filter((b) => (b.trades ?? 0) > 0).length;
    notes.push(`${pair}: ${bars.length.toLocaleString()} one-minute bars of Kraken aggressor data${bars.length ? ` since ${new Date(bars[0]!.t).toISOString().slice(0, 16).replace("T", " ")} UTC` : ""}, ${withTrades.toLocaleString()} with trades`);
    let gammaAt: ((t: number) => GammaPoint | null) | undefined;
    if (variant === "full") {
      const currency = dealerFeedCurrency(asset);
      if (!currency) {
        notes.push(`${pair}: Full mode not run: no options feed for ${asset}`);
        continue;
      }
      const snaps = await dealerGammaHistory(currency, now - WINDOW_MS, now, p.gex_neutral_band_pct);
      notes.push(`${currency}: ${snaps.length.toLocaleString()} stored dealer-gamma snapshots${snaps.length ? ` since ${new Date(snaps[0]!.observedAt).toISOString().slice(0, 16).replace("T", " ")} UTC` : ""}`);
      let k = 0;
      gammaAt = (t: number) => {
        // The latest snapshot observed by the bar's close and no older than the feed-age limit.
        const close = t + 60_000;
        while (k + 1 < snaps.length && snaps[k + 1]!.observedAt <= close) k++;
        const s = snaps[k];
        if (!s || s.observedAt > close || close - s.observedAt > p.dealer_feed_age_s * 1000) return null;
        return { regime: s.regime, levels: s.levels.map((l) => ({ price: l.price, kind: l.kind })) };
      };
    }
    if (bars.length < p.min_bars + 2) continue;
    runs.push({ pair, bars, result: simulateHedge({ pair, bars, params: p, feeRate: DEFAULT_TAKER_RATE, equityUsd: BACKTEST_EQUITY_USD, ...(gammaAt ? { gammaAt } : {}) }) });
  }
  const summary = summarizeHedge({
    mode: variant,
    runs,
    assumptions: [
      "Simulation, not a trading record, and not a claim of profitability.",
      "Entries fill at the next bar's open plus slippage against the trade; the historical spread is not known, so the spread check is not applied.",
      `Fees ${(DEFAULT_TAKER_RATE * 100).toFixed(2)}% per side; ${p.slippage_bps} bps slippage per fill; sized at ${p.risk_per_trade_pct}% risk of a nominal $${BACKTEST_EQUITY_USD.toLocaleString()}.`,
      "A candle that touches both the stop and the target is counted as a stop (labelled ambiguous).",
      variant === "flow" ? "Levels: prior UTC-day high/low and prior 20-bar high/low, signal bar excluded." : "Levels and regime only from dealer-gamma snapshots stored at the time; bars without one are not traded.",
    ],
  });
  if (variant === "full" && summary.bars > 0 && summary.barsWithoutGamma >= summary.bars - runs.length * p.min_bars) insufficient = true;
  if (variant === "full" && runs.length === 0) insufficient = true;
  const dataNote = `${insufficient ? "Insufficient point-in-time options data. " : ""}${notes.join(" · ")}`;
  const row = {
    kind, scope, params_hash, params: p as never,
    result: { summary, dataNote, insufficient } as never,
    candles_from: summary.fromMs ? new Date(summary.fromMs).toISOString() : null,
    candles_to: summary.toMs ? new Date(summary.toMs).toISOString() : null,
    computed_at: new Date(now).toISOString(),
  };
  await d.from("backtests").upsert(row, { onConflict: "kind,scope,params_hash" });
  return { summary, computedAt: row.computed_at, dataNote, insufficient };
}
