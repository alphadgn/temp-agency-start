import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { backtestSpot, type BacktestResult } from "@/domain/backtest";
import { DEFAULT_TAKER_RATE } from "@/domain/fees";
import { PRESETS, PRESET_IDS, presetSpotFloor, presetStakeUsd, type PresetId } from "@/domain/presets";

/**
 * The track record. It replays the house strategies over Kraken's own candle
 * history, so every figure comes from prices that really printed. It is a
 * replay and it says so: a candle has no order book, so fills are taken at the
 * close and nothing here is a record of money that changed hands.
 */

export interface PresetRun {
  readonly preset: PresetId;
  readonly name: string;
  readonly summary: string;
  readonly stakeUsd: number;
  readonly edgeFloorPoints: number;
  readonly pairs: readonly BacktestResult[];
  readonly trades: number;
  readonly wins: number;
  readonly hitRate: number | null;
  readonly netPnlUsd: number;
  readonly maxDrawdownUsd: number;
}

export interface TrackRecord {
  readonly readAtIso: string;
  readonly intervalMinutes: number;
  readonly barsPerPair: number;
  readonly feeRate: number;
  readonly pairs: readonly string[];
  readonly runs: readonly PresetRun[];
  readonly note: string;
  readonly problem: string | null;
}

const PAIRS = ["XBT/USD", "ETH/USD", "SOL/USD"] as const;

export const readTrackRecord = createServerFn({ method: "GET" })
  .inputValidator((data: unknown) =>
    z
      .object({ intervalMinutes: z.union([z.literal(60), z.literal(240), z.literal(1440)]).default(60) })
      .parse(data ?? {}),
  )
  .handler(async ({ data }): Promise<TrackRecord> => {
    const { assetPairs, ohlcCloses } = await import("@/lib/kraken.server");
    const readAtIso = new Date().toISOString();

    let series: { pair: string; closes: number[] }[] = [];
    let problem: string | null = null;
    try {
      const specs = await assetPairs();
      for (const pair of PAIRS) {
        const spec = specs.get(pair);
        if (!spec) continue;
        const closes = await ohlcCloses(spec, data.intervalMinutes);
        if (closes.length > 40) series.push({ pair, closes });
      }
    } catch (e) {
      problem = e instanceof Error ? e.message : "Kraken's candle history could not be read.";
      series = [];
    }

    const runs: PresetRun[] = PRESET_IDS.map((id) => {
      const stakeUsd = presetStakeUsd(id);
      const edgeFloorPoints = presetSpotFloor(id);
      const pairs = series.map((s) =>
        backtestSpot(s.pair, s.closes, {
          edgeFloorPoints,
          feeRate: DEFAULT_TAKER_RATE,
          stakeUsd,
          maxBars: 48,
        }),
      );
      const trades = pairs.reduce((n, p) => n + p.trades.length, 0);
      const wins = pairs.reduce((n, p) => n + p.wins, 0);
      return {
        preset: id,
        name: PRESETS[id].name,
        summary: PRESETS[id].summary,
        stakeUsd,
        edgeFloorPoints,
        pairs,
        trades,
        wins,
        hitRate: trades === 0 ? null : wins / trades,
        netPnlUsd: pairs.reduce((n, p) => n + p.netPnlUsd, 0),
        maxDrawdownUsd: pairs.reduce((n, p) => Math.max(n, p.maxDrawdownUsd), 0),
      };
    });

    return {
      readAtIso,
      intervalMinutes: data.intervalMinutes,
      barsPerPair: series[0]?.closes.length ?? 0,
      feeRate: DEFAULT_TAKER_RATE,
      pairs: series.map((s) => s.pair),
      runs,
      note:
        "Every price here printed on Kraken. Entries and exits are taken at the close of a bar because a candle carries no order book, so treat this as how the rules behaved on past prices, not as trades that happened.",
      problem,
    };
  });
