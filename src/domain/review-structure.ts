/**
 * One per-pair structure summary for a Think Tank review and a strategy card.
 * It adds to the entry checklist. It does not replace the 4h base, the
 * 0.15% spread gate, or the reward:risk gate, and it never places an order.
 */

import { atr, divergenceOf } from "@/domain/market-confluence";
import { marketOverlays } from "@/domain/market-overlays";
import type { Bar } from "@/domain/market-conditions";
import { rewardRiskAfterFees } from "@/domain/scan-indicators";
import { SCAN_CHECKLIST } from "@/domain/scan-checklist-config";
import { spreadWithinLimit } from "@/domain/scan-indicators";
import { ema, type Candle } from "@/domain/indicators";
import { vwapDistanceAtr } from "@/domain/market-signals";
import { nearestCmeGaps, openCmeGaps, type CmeGap, type NearestCmeGaps } from "@/domain/cme-gaps";
import {
  bidAskSpreadPct,
  depthImbalances,
  restingWalls,
  spoofWalls,
  walkBook,
  REVIEW_WALK_QUOTE_USD,
  type BookLevel,
  type DepthImbalance,
  type DepthSnapshot,
  type RestingWall,
  type SpoofWall,
  type WalkFill,
} from "@/domain/book-structure";
import { projectLiquidationClusters, type LiquidationProjection } from "@/domain/liquidation-clusters";
import { volumeProfile, type VolumeProfile } from "@/domain/volume-profile";
import { cotPosition, type CotObservation, type CotPosition } from "@/domain/cot-positioning";
import { scoreConfluenceSet, thinkTankFilterIds, type ConfluenceScore } from "@/domain/confluence-filters";
import type { SignalReadings } from "@/domain/signals";

export interface ScoredOverlay {
  readonly id: string;
  readonly label: string;
  readonly state: "pass" | "fail" | "na";
  readonly weight: number;
  readonly detail: string;
}

export interface PairStructureSummary {
  readonly pair: string;
  readonly asset: string;
  readonly confluenceOnly: true;
  readonly cme: { readonly status: "na"; readonly reason: string } | { readonly status: "ok"; readonly reference: "BTC"; readonly note: string; readonly unfilled: number; readonly nearest: NearestCmeGaps };
  readonly book: {
    readonly imbalance: readonly DepthImbalance[];
    readonly walk: WalkFill;
    readonly walls: readonly RestingWall[];
    readonly spoofs: readonly SpoofWall[];
    readonly spreadPct: number | null;
    readonly spreadGate: "pass" | "fail" | "na";
    readonly thinBook: "pass" | "fail" | "na";
    readonly makerRatio: number | null;
    readonly makerRatioWithWalk: number | null;
  };
  readonly liquidation: LiquidationProjection | { readonly source: "na"; readonly label: string; readonly clusters: readonly []; readonly above: null; readonly below: null };
  readonly volumeProfile: VolumeProfile;
  readonly cot: { readonly btc: CotPosition; readonly eth: CotPosition };
  readonly filters: ConfluenceScore;
  readonly overlays: readonly ScoredOverlay[];
}

export interface StructureInput {
  readonly pair: string;
  readonly asset: string;
  readonly price: number | null;
  readonly btcPrice: number | null;
  readonly lean: "long" | "short" | "no_trade";
  readonly bars4h: readonly Bar[];
  readonly hourly: readonly Candle[];
  readonly bid: number | null;
  readonly ask: number | null;
  readonly bids: readonly BookLevel[];
  readonly asks: readonly BookLevel[];
  readonly snapshots: readonly DepthSnapshot[];
  readonly walkQuoteUsd?: number;
  readonly invalidation: number | null;
  readonly target: number | null;
  readonly makerRatio: number | null;
  readonly cmeGaps: readonly CmeGap[];
  readonly fundingRate: number | null;
  readonly fundingZ: number | null;
  readonly openInterest: number | null;
  readonly oiQuadrant: 1 | 2 | 3 | 4 | null;
  readonly basisBps: number | null;
  readonly recentPrices: readonly number[];
  readonly liquidation?: LiquidationProjection | null;
  readonly cotRows: readonly CotObservation[];
  readonly readings?: SignalReadings;
  readonly bookQuoteUsd: number | null;
}

const r2 = (value: number) => (Math.abs(value) >= 100 ? Math.round(value * 100) / 100 : Math.round(value * 10000) / 10000);

export function scoreReviewOverlays(input: Pick<StructureInput, "bars4h" | "hourly" | "lean" | "price" | "fundingRate" | "fundingZ" | "openInterest" | "oiQuadrant" | "basisBps">): ScoredOverlay[] {
  const closes = input.bars4h.map((bar) => bar.close);
  const price = input.price ?? closes.at(-1) ?? null;
  const overlays = marketOverlays(input.bars4h);
  const ema200 = ema(closes, 200);
  const atr14 = atr(input.bars4h, 14);
  const divergence = divergenceOf(closes);
  const vwap = input.hourly.length > 0 ? vwapDistanceAtr(input.hourly) : null;
  const lean = input.lean;
  const rows: ScoredOverlay[] = [
    directional("bollinger", "Bollinger 20 ± 2σ", overlays.bollinger ? (overlays.bollinger.position === "above" ? "bearish" : overlays.bollinger.position === "below" ? "bullish" : "neutral") : "na", lean, overlays.bollinger ? `price ${overlays.bollinger.position}, z ${overlays.bollinger.z === null ? "unknown" : r2(overlays.bollinger.z)}` : "not enough closed bars"),
    directional("ichimoku", "Ichimoku 9/26/52", overlays.ichimoku ? (overlays.ichimoku.position === "above" ? "bullish" : overlays.ichimoku.position === "below" ? "bearish" : "neutral") : "na", lean, overlays.ichimoku ? `price ${overlays.ichimoku.position} the cloud` : "cloud not ready"),
    directional("ema200", "EMA200", price === null || ema200 === null ? "na" : price > ema200 ? "bullish" : price < ema200 ? "bearish" : "neutral", lean, ema200 === null || price === null ? "not enough closed bars" : `price ${r2(price)} vs EMA200 ${r2(ema200)}`),
    measured("atr14", "ATR(14)", atr14 === null ? "na" : "pass", atr14 === null ? "not enough closed bars" : String(r2(atr14))),
    directional("session_vwap", "Session VWAP", vwap === null ? "na" : vwap > 1 ? "bearish" : vwap < -1 ? "bullish" : "neutral", lean, vwap === null ? "no hourly VWAP" : `${r2(vwap)} ATR from session VWAP`),
    directional("rsi_divergence", "Regular RSI divergence", divergence === "neutral" ? "neutral" : divergence, lean, divergence === "neutral" ? "no regular divergence" : `${divergence} divergence`),
    measured("volatility", "Volatility compression / expansion", volatilityOf(input.bars4h) === "unknown" ? "na" : "pass", volatilityOf(input.bars4h)),
    directional("funding", "Funding", fundingBias(input.fundingZ, input.fundingRate), lean, input.fundingZ === null ? (input.fundingRate === null ? "no funding read" : `funding ${r2(input.fundingRate)}`) : `funding z ${r2(input.fundingZ)}`),
    directional("open_interest", "Open interest", oiBias(input.oiQuadrant, input.openInterest), lean, input.oiQuadrant === null ? "no open-interest change" : `quadrant ${input.oiQuadrant}`),
    directional("basis", "Basis", input.basisBps === null ? "na" : input.basisBps > 20 ? "bearish" : input.basisBps < -20 ? "bullish" : "neutral", lean, input.basisBps === null ? "no basis" : `${r2(input.basisBps)} bps`),
  ];
  return rows;
}

function volatilityOf(bars: readonly Bar[]): "compression" | "expansion" | "normal" | "unknown" {
  const current = atr(bars, 14);
  if (current === null || bars.length < 60) return "unknown";
  const series = Array.from({ length: 30 }, (_, i) => atr(bars.slice(0, bars.length - i), 14)).filter((value): value is number => value !== null);
  if (series.length === 0) return "unknown";
  const avg = series.reduce((sum, value) => sum + value, 0) / series.length;
  if (!(avg > 0)) return "unknown";
  return current < avg * 0.8 ? "compression" : current > avg * 1.25 ? "expansion" : "normal";
}

function fundingBias(z: number | null, rate: number | null): "bullish" | "bearish" | "neutral" | "na" {
  if (z !== null && Number.isFinite(z)) {
    if (z > 2) return "bearish";
    if (z < -2) return "bullish";
    return "neutral";
  }
  if (rate === null || !Number.isFinite(rate)) return "na";
  if (rate > 0.0002) return "bearish";
  if (rate < -0.0002) return "bullish";
  return "neutral";
}

function oiBias(quadrant: 1 | 2 | 3 | 4 | null, oi: number | null): "bullish" | "bearish" | "neutral" | "na" {
  if (quadrant === null && (oi === null || !(oi > 0))) return "na";
  if (quadrant === 1 || quadrant === 2) return "bullish";
  if (quadrant === 3 || quadrant === 4) return "bearish";
  return oi !== null ? "neutral" : "na";
}

function directional(id: string, label: string, bias: "bullish" | "bearish" | "neutral" | "na", lean: "long" | "short" | "no_trade", detail: string): ScoredOverlay {
  if (bias === "na") return { id, label, state: "na", weight: 0, detail };
  if (lean === "no_trade" || bias === "neutral") return { id, label, state: "pass", weight: 0, detail };
  const agrees = (lean === "long" && bias === "bullish") || (lean === "short" && bias === "bearish");
  return { id, label, state: agrees ? "pass" : "fail", weight: agrees ? 1 : -1, detail };
}

function measured(id: string, label: string, state: "pass" | "na", detail: string): ScoredOverlay {
  return { id, label, state, weight: 0, detail };
}

export function cmeSummary(asset: string, gaps: readonly CmeGap[], btcPrice: number | null, pairPrice: number | null): PairStructureSummary["cme"] {
  const reference = asset === "BTC" ? pairPrice ?? btcPrice : btcPrice;
  if (gaps.length === 0 && reference === null) return { status: "na", reason: "CME Bitcoin futures were not read" };
  const nearest = nearestCmeGaps(gaps, reference);
  const note = asset === "BTC" ? "Unfilled CME gaps are confluence magnets, not a gate." : "BTC CME gaps, used as confluence magnets on this correlated pair. Levels are BTC prices.";
  return { status: "ok", reference: "BTC", note, unfilled: openCmeGaps(gaps).length, nearest };
}

export function buildPairStructure(input: StructureInput): PairStructureSummary {
  const spread = input.bid === null || input.ask === null ? { pass: false, spreadPct: null } : spreadWithinLimit(input.bid, input.ask);
  const spreadPct = spread.spreadPct ?? bidAskSpreadPct(input.bid, input.ask);
  const walk = walkBook(input.lean === "short" ? "sell" : "buy", input.bids, input.asks, input.walkQuoteUsd ?? REVIEW_WALK_QUOTE_USD);
  const thin = input.bookQuoteUsd === null ? "na" : input.bookQuoteUsd >= SCAN_CHECKLIST.deepCheck.minTopBookQuoteUsd ? "pass" : "fail";
  const makerRatioWithWalk = ratioWithWalk(input, walk.slippagePct);
  const liquidation = input.liquidation ?? (input.price === null ? null : projectLiquidationClusters({ price: input.price, openInterest: input.openInterest, fundingRate: input.fundingRate, recentPrices: input.recentPrices }));
  const overlays = scoreReviewOverlays(input);
  return {
    pair: input.pair,
    asset: input.asset,
    confluenceOnly: true,
    cme: cmeSummary(input.asset, input.cmeGaps, input.btcPrice, input.price),
    book: {
      imbalance: input.bids.length && input.asks.length ? depthImbalances(input.bids, input.asks) : [],
      walk,
      walls: restingWalls(snapshotsWithLive(input)),
      spoofs: spoofWalls(snapshotsWithLive(input)),
      spreadPct,
      spreadGate: input.bid === null || input.ask === null ? "na" : spread.pass ? "pass" : "fail",
      thinBook: thin as "pass" | "fail" | "na",
      makerRatio: input.makerRatio,
      makerRatioWithWalk,
    },
    liquidation: liquidation ?? { source: "na", label: "No price, so no liquidation projection.", clusters: [], above: null, below: null },
    volumeProfile: volumeProfile(input.bars4h.map((bar) => ({ high: bar.high, low: bar.low, close: bar.close, volume: bar.volume }))),
    cot: { btc: cotPosition(input.cotRows, "BTC"), eth: cotPosition(input.cotRows, "ETH") },
    filters: scoreConfluenceSet(thinkTankFilterIds(), input.readings),
    overlays,
  };
}

function snapshotsWithLive(input: StructureInput): DepthSnapshot[] {
  const live = input.bids.length && input.asks.length ? [{ at: Date.now(), bids: input.bids, asks: input.asks }] : [];
  return [...input.snapshots, ...live];
}

function ratioWithWalk(input: StructureInput, slippagePct: number | null): number | null {
  if (input.price === null || input.invalidation === null || input.target === null) return null;
  if (input.lean !== "long" && input.lean !== "short") return null;
  if (slippagePct === null || !Number.isFinite(slippagePct)) return null;
  return rewardRiskAfterFees({
    entry: input.price,
    stop: input.invalidation,
    target: input.target,
    direction: input.lean,
    roundTripFeePct: SCAN_CHECKLIST.rewardRisk.makerRoundTripPct + Math.max(0, slippagePct),
  });
}
