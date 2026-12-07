/**
 * One pair summary for a Think Tank review. The 4h checklist is unchanged.
 * Every factor here is confluence: a miss adds weight and does not block.
 */
import { scoreAnalysisFilters, type AnalysisFilterSet, type FilterScore } from "@/domain/analysis-filters";
import {
  DEPTH_BANDS,
  RESEARCH_NOTIONAL_USD,
  bookMid,
  depthImbalance,
  persistentWalls,
  rewardRiskAfterWalk,
  spoofFromSnapshots,
  spreadGate,
  thinBookGate,
  walkAsks,
  type BookWall,
  type DepthBook,
  type DepthSnapshot,
} from "@/domain/book-depth";
import { btcMagnet, nearestGaps, returnCorrelation, type CmeGap, type NearestGaps } from "@/domain/cme-gaps";
import { atr, confluence, divergenceOf } from "@/domain/market-confluence";
import type { Bar } from "@/domain/market-conditions";
import { marketOverlays } from "@/domain/market-overlays";
import {
  bollingerSqueeze,
  bollingerZ,
  macdHistPct,
  realisedVolPercentile,
  rvol,
  washPumpFlag,
} from "@/domain/market-signals";
import { nearestLiquidationClusters, projectLiquidationClusters, type ClusterRead } from "@/domain/liquidation-clusters";
import { cotPosition, type CotPosition, type CotPrint } from "@/domain/cot-positioning";
import type { FuturesSnapshot } from "@/domain/scan-checklist";
import { SIGNALS, type SignalReading } from "@/domain/signals";
import { volumeProfile, type VolumeProfile } from "@/domain/volume-profile";

export interface OverlayScore {
  readonly id: string;
  readonly label: string;
  readonly state: "pass" | "fail" | "na";
  readonly detail: string;
  readonly weight: 1 | -1 | null;
}

export interface PairAnalysis {
  readonly blocksTrade: false;
  readonly cme: {
    readonly applies: boolean;
    readonly correlation: number | null;
    readonly detail: string;
    readonly nearest: NearestGaps;
  };
  readonly book: {
    readonly spreadPct: number | null;
    readonly spreadGate: "pass" | "fail";
    readonly spreadDetail: string;
    readonly thinBook: "pass" | "fail" | "na";
    readonly thinDetail: string;
    readonly imbalance: readonly { bandPct: number; value: number | null }[];
    readonly walkSlippagePct: number | null;
    readonly walkDetail: string;
    readonly rewardRiskAfterWalk: number | null;
    readonly walls: readonly BookWall[];
    readonly spoof: "pass" | "fail" | "na";
    readonly spoofDetail: string;
  };
  readonly liquidations: {
    readonly source: "projection" | "coinglass" | "na";
    readonly label: string;
    readonly above: { price: number; side: "long" | "short" } | null;
    readonly below: { price: number; side: "long" | "short" } | null;
  };
  readonly volumeProfile: VolumeProfile | null;
  readonly cot: {
    readonly state: "pass" | "fail" | "na";
    readonly detail: string;
    readonly position: CotPosition | null;
  };
  readonly overlays: readonly OverlayScore[];
  readonly filters: readonly FilterScore[];
  readonly confluenceScore: number;
  readonly confluenceOf: number;
}

export interface ReviewInput {
  readonly asset: string;
  readonly price: number | null;
  readonly direction: "long" | "short" | null;
  readonly bars: readonly Bar[];
  readonly btcCloses: readonly number[];
  readonly bid: number | null;
  readonly ask: number | null;
  readonly book: DepthBook | null;
  readonly thinBookUsd: number | null;
  readonly snapshots: readonly DepthSnapshot[];
  readonly futures: FuturesSnapshot | "na" | "unavailable";
  readonly gaps: readonly CmeGap[];
  readonly cotPrints: readonly CotPrint[];
  readonly liquidation: ClusterRead | null;
  readonly entry: number | null;
  readonly stop: number | null;
  readonly target: number | null;
  readonly enabledFilters?: AnalysisFilterSet;
}

const round = (value: number) => Math.round(value * 100) / 100;

function directional(
  id: string,
  label: string,
  bias: "long" | "short" | null,
  direction: "long" | "short" | null,
  detail: string,
): OverlayScore {
  if (bias === null || direction === null) return { id, label, state: "na", weight: null, detail };
  const agree = bias === direction;
  return { id, label, state: agree ? "pass" : "fail", weight: agree ? 1 : -1, detail };
}

function overlayScores(input: ReviewInput): OverlayScore[] {
  const closes = input.bars.map((bar) => bar.close);
  const price = input.price;
  const overlays = marketOverlays(input.bars);
  const folded = confluence(input.bars);
  const direction = input.direction;
  const vwap = sessionVwap(input.bars);
  const atr14 = atr(input.bars, 14);
  const scores: OverlayScore[] = [];

  const z = overlays.bollinger?.z ?? null;
  const bollingerAgrees =
    z === null || direction === null ? null : direction === "long" ? z <= 1.5 : z >= -1.5;
  scores.push({
    id: "bollinger",
    label: "Bollinger 20±2σ",
    state: bollingerAgrees === null ? "na" : bollingerAgrees ? "pass" : "fail",
    weight: bollingerAgrees === null ? null : bollingerAgrees ? 1 : -1,
    detail: z === null ? "Bollinger z: n/a" : `Bollinger z ${round(z)} (${overlays.bollinger?.position ?? "unknown"})`,
  });
  const squeeze = bollingerSqueeze(closes);
  scores.push({
    id: "bollinger_squeeze",
    label: "Bollinger squeeze",
    state: squeeze === null ? "na" : squeeze >= 1 ? "pass" : "fail",
    weight: squeeze === null ? null : squeeze >= 1 ? 1 : -1,
    detail: squeeze === null ? "Bollinger squeeze: n/a" : squeeze >= 1 ? "Band width is in a squeeze" : "Band width is not in a squeeze",
  });
  const cloud = overlays.ichimoku?.position ?? null;
  scores.push(
    directional(
      "ichimoku",
      "Ichimoku 9/26/52",
      cloud === "above" ? "long" : cloud === "below" ? "short" : null,
      direction,
      cloud === null ? "Ichimoku cloud: n/a" : `Price is ${cloud} the cloud`,
    ),
  );
  const ema200 = folded.ema200;
  scores.push(
    directional(
      "ema200",
      "EMA200",
      price === null || ema200 === null ? null : price > ema200 ? "long" : price < ema200 ? "short" : null,
      direction,
      ema200 === null ? "EMA200: n/a" : `EMA200 ${round(ema200)}`,
    ),
  );
  scores.push({
    id: "atr14",
    label: "ATR(14)",
    state: atr14 === null ? "na" : "pass",
    weight: null,
    detail: atr14 === null ? "ATR(14): n/a" : `ATR(14) ${round(atr14)}. Reported, not a directional weight.`,
  });
  scores.push(
    directional(
      "vwap",
      "Session VWAP",
      price === null || vwap === null ? null : price > vwap ? "long" : price < vwap ? "short" : null,
      direction,
      vwap === null ? "Session VWAP: n/a" : `24h VWAP from the last six 4h bars ${round(vwap)}`,
    ),
  );
  const div = divergenceOf(closes);
  scores.push(
    directional(
      "rsi_divergence",
      "RSI divergence",
      div === "bullish" ? "long" : div === "bearish" ? "short" : null,
      direction,
      div === "neutral" ? "No regular RSI divergence" : `${div} RSI divergence`,
    ),
  );
  const vol = folded.volatility;
  scores.push({
    id: "volatility",
    label: "Volatility compression",
    state: vol === "unknown" ? "na" : vol === "compression" ? "pass" : "fail",
    weight: vol === "unknown" ? null : vol === "compression" ? 1 : -1,
    detail: vol === "unknown" ? "Volatility regime: n/a" : `Volatility is ${vol}`,
  });

  const futures = typeof input.futures === "object" ? input.futures : null;
  const funding = futures?.fundingRate ?? null;
  scores.push(
    directional(
      "funding",
      "Funding",
      funding === null ? null : funding > 0 ? "short" : funding < 0 ? "long" : null,
      direction,
      funding === null ? `Funding: n/a (${input.futures === "na" ? "no perpetual" : "not read"})` : `Funding ${funding}`,
    ),
  );
  const oi = futures?.openInterest ?? null;
  scores.push({
    id: "open_interest",
    label: "Open interest",
    state: "na",
    weight: null,
    detail: oi === null ? "Open interest: n/a (one print is not a change)" : `Open interest ${round(oi)}. One print, so the quadrant is n/a.`,
  });
  const basis = futures?.basisPct ?? null;
  scores.push(
    directional(
      "basis",
      "Basis",
      basis === null ? null : basis > 0.2 ? "short" : basis < -0.2 ? "long" : null,
      direction,
      basis === null ? "Basis: n/a" : `Basis ${round(basis)}%`,
    ),
  );
  return scores;
}

function sessionVwap(bars: readonly Bar[]): number | null {
  const session = bars.slice(-6);
  let pv = 0;
  let volume = 0;
  for (const bar of session) {
    pv += ((bar.high + bar.low + bar.close) / 3) * bar.volume;
    volume += bar.volume;
  }
  return volume > 0 ? pv / volume : null;
}

/** Readings the scan can score from the candles, book and futures it already holds. */
export function readingsFromReview(input: ReviewInput, spoofValue: number | null, spoofNote: string): Record<string, SignalReading> {
  const closes = input.bars.map((bar) => bar.close);
  const at = 0;
  const source = "Think Tank scan";
  const na = (note: string): SignalReading => ({ value: null, at: null, source, note });
  const value = (n: number | null, note?: string): SignalReading =>
    n === null || !Number.isFinite(n) ? na(note ?? "not enough scan candles") : { value: n, at, source, ...(note ? { note } : {}) };
  const futures = typeof input.futures === "object" ? input.futures : null;
  const optionsNote = input.asset === "BTC" || input.asset === "ETH" ? "options snapshot is not on this scan" : "n/a: BTC/ETH only";
  const out: Record<string, SignalReading> = {};
  for (const spec of SIGNALS) out[spec.id] = na("not read on this scan");
  out["rvol"] = value(rvol(input.bars.map((bar, i) => ({ t: i, o: bar.close, h: bar.high, l: bar.low, c: bar.close, v: bar.volume }))));
  const vwap = sessionVwap(input.bars);
  const atr14 = atr(input.bars, 14);
  const price = input.price;
  out["vwap_distance"] =
    price === null || vwap === null || atr14 === null || atr14 <= 0
      ? na("not enough scan candles")
      : { value: (price - vwap) / atr14, at, source };
  out["bollinger_z"] = value(bollingerZ(closes));
  out["bollinger_squeeze"] = value(bollingerSqueeze(closes));
  out["macd_hist"] = value(macdHistPct(closes));
  out["rv_regime"] = value(realisedVolPercentile(closes));
  const overlays = marketOverlays(input.bars);
  out["ichimoku_cloud_position"] =
    overlays.ichimoku === null
      ? na("not enough cloud history")
      : { value: overlays.ichimoku.position === "above" ? 1 : overlays.ichimoku.position === "below" ? -1 : 0, at, source };
  out["fibonacci_distance_pct"] =
    overlays.fibonacci === null || price === null || price <= 0
      ? na("no confirmed swing leg")
      : { value: Math.min(...overlays.fibonacci.levels.map((level) => (Math.abs(price - level.price) / price) * 100)), at, source };
  out["basis_bps"] =
    futures?.basisPct === null || futures?.basisPct === undefined
      ? na(input.futures === "na" ? "no perpetual" : "futures were not read")
      : { value: futures.basisPct * 100, at, source: "Kraken Futures" };
  out["funding_z"] = na("funding history is not on this scan");
  out["oi_long_liquidation"] = na("open-interest change is not on this scan");
  out["liquidation_cascade"] = na("15-minute open interest is not on this scan");
  out["spoof_guard"] = spoofValue === null ? na(spoofNote) : { value: spoofValue, at, source: "Kraken Depth snapshots", note: spoofNote };
  for (const id of ["gex", "gamma_flip_distance", "max_pain_distance", "put_call", "iv_rv"]) out[id] = na(optionsNote);
  for (const id of ["analogue_p_tp", "analogue_p_up"]) out[id] = na("analogue history is not on this scan");
  for (const id of ["flow_imbalance", "cvd", "cvd_divergence", "large_print_share"]) out[id] = na("trade-flow bars are not on this scan");
  const last = input.bars.at(-1);
  const prev = input.bars.at(-2);
  if (last && prev) {
    const flag = washPumpFlag({
      rvol: out["rvol"]?.value ?? null,
      movePrice: last.close - prev.close,
      atr: atr14,
      depthUsd: input.thinBookUsd,
      thinDepthUsd: 50_000,
    });
    out["wash_pump_guard"] = flag === null ? na("not enough scan candles") : { value: flag, at, source };
  }
  return out;
}

export function buildPairAnalysis(input: ReviewInput): PairAnalysis {
  const spread = spreadGate(input.bid, input.ask);
  const thin = thinBookGate(input.thinBookUsd);
  const mid = input.book ? bookMid(input.book) : null;
  const imbalance =
    input.book && mid !== null
      ? DEPTH_BANDS.map((band) => ({ bandPct: band * 100, value: depthImbalance(input.book!, mid, band) }))
      : DEPTH_BANDS.map((band) => ({ bandPct: band * 100, value: null }));
  const walk = input.book && mid !== null ? walkAsks(input.book, mid) : null;
  const snaps = input.book && mid !== null ? [...input.snapshots, { at: Date.now(), mid, bids: input.book.bids, asks: input.book.asks }] : input.snapshots;
  const spoof = spoofFromSnapshots(snaps);
  const walls = persistentWalls(snaps);
  const correlation = input.asset === "BTC" ? 1 : returnCorrelation(input.btcCloses, input.bars.map((bar) => bar.close));
  const applies = btcMagnet(input.asset, input.asset === "BTC" ? 1 : correlation);
  const nearest = applies ? nearestGaps(input.price, input.gaps) : { inside: null, above: null, below: null };
  const recorded = typeof input.futures === "object" ? input.futures : null;
  const clusters = nearestLiquidationClusters(
    input.price,
    input.liquidation ??
      projectLiquidationClusters({
        prices: input.bars.map((bar) => bar.close),
        openInterest: recorded?.openInterest ?? null,
        fundingRate: recorded?.fundingRate ?? null,
      }),
  );
  const cotAsset = input.asset === "BTC" || input.asset === "ETH" ? input.asset : null;
  const position = cotAsset ? cotPosition(cotAsset, input.cotPrints) : null;
  const readings = readingsFromReview(input, spoof.value, spoof.detail);
  const filters = scoreAnalysisFilters(readings, input.enabledFilters);
  const overlays = overlayScores(input);
  const overlayWeights = overlays.filter((row) => row.weight !== null);
  const after =
    walk?.slippagePct !== null && walk?.slippagePct !== undefined && input.entry && input.stop && input.target && input.direction
      ? rewardRiskAfterWalk({
          entry: input.entry,
          stop: input.stop,
          target: input.target,
          direction: input.direction,
          slippagePct: walk.slippagePct,
        })
      : null;
  return {
    blocksTrade: false,
    cme: {
      applies,
      correlation: input.asset === "BTC" ? 1 : correlation,
      detail: applies
        ? input.asset === "BTC"
          ? "BTC CME gaps are magnets and targets."
          : `Correlation ${correlation === null ? "n/a" : round(correlation)} with BTC. Open gaps are magnets.`
        : correlation === null
          ? "n/a: not enough overlapping closes to call this pair BTC-correlated."
          : `Correlation ${round(correlation)} is below 0.5, so CME gaps are not used.`,
      nearest,
    },
    book: {
      spreadPct: spread.spreadPct,
      spreadGate: spread.state,
      spreadDetail: spread.detail,
      thinBook: thin.state,
      thinDetail: thin.detail,
      imbalance,
      walkSlippagePct: walk?.slippagePct ?? null,
      walkDetail: walk
        ? walk.complete
          ? `Walk of $${RESEARCH_NOTIONAL_USD} costs about ${walk.slippagePct === null ? "n/a" : `${round(walk.slippagePct)}%`} versus mid. Research estimate, not an order.`
          : `The book cannot fill $${RESEARCH_NOTIONAL_USD}.`
        : "Depth was not read.",
      rewardRiskAfterWalk: after,
      walls,
      spoof: spoof.value === null ? "na" : spoof.value >= 1 ? "fail" : "pass",
      spoofDetail: spoof.detail,
    },
    liquidations: {
      source: clusters?.source ?? "na",
      label: clusters?.label ?? "n/a: futures inputs were not read.",
      above: clusters?.above ? { price: clusters.above.price, side: clusters.above.side } : null,
      below: clusters?.below ? { price: clusters.below.price, side: clusters.below.side } : null,
    },
    volumeProfile: volumeProfile(input.bars),
    cot: {
      state: cotAsset === null ? "na" : position === null ? "na" : position.extreme ? "fail" : "pass",
      detail:
        cotAsset === null
          ? "COT: n/a (CME BTC and ETH only)"
          : position === null
            ? "COT: n/a (fewer than four weekly prints)"
            : `COT ${position.asset} leveraged-fund net percentile ${round(position.percentile)} as of ${position.reportDate}${position.extreme ? " (extreme)" : ""}`,
      position,
    },
    overlays,
    filters: filters.filters,
    confluenceScore: filters.score + overlayWeights.reduce((sum, row) => sum + (row.weight ?? 0), 0),
    confluenceOf: filters.of + overlayWeights.length,
  };
}
