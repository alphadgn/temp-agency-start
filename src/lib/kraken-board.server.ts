import {
  assessSpot,
  canonicalPair,
  SPOT_REFUSAL_LABEL,
  type PairSpec,
  type SpotAssessment,
  type SpotRefusal,
} from "@/domain/kraken";
import { assetPairs, bookDepthQuote, ohlcCloses, realisedSigma, ticker } from "@/lib/kraken.server";
import { rsi } from "@/domain/indicators";
import { RSI_PERIOD } from "@/domain/strategy";

/**
 * The Kraken side of the board. Real prices only. Nothing here fabricates a
 * quote, and a pair the venue will not quote is reported as unpriceable with
 * the reason rather than dropped or shown as zero.
 */

/** One hour bars, the same granularity the Polymarket path prices from. */
export const SPOT_INTERVAL_MINUTES = 60;
const BARS_PER_YEAR = 24 * 365;

export interface SpotMarket {
  readonly pairId: string;
  readonly spec: PairSpec;
  readonly assessment: SpotAssessment;
  /** Liquidity facts, quote currency, from Kraken's public ticker and book. */
  readonly liquidity: SpotLiquidity;
  /** RSI(14) of the same hourly closes the mean came from; null when too few closes. */
  readonly rsi: number | null;
}

export interface SpotLiquidity {
  readonly bid: number | null;
  readonly ask: number | null;
  /** 24h base volume x 24h VWAP. null when Kraken did not report it. */
  readonly volume24hQuote: number | null;
  /** Top-25 levels both sides. null when the book read failed. */
  readonly depthQuote: number | null;
}

export interface SpotUnpriceable {
  readonly pairId: string;
  readonly code: SpotRefusal | "not_listed";
  readonly reason: string;
}

export interface SpotBoard {
  readonly readAt: number;
  readonly priceable: readonly SpotMarket[];
  readonly unpriceable: readonly SpotUnpriceable[];
}

/** Strategy assets are spelled BTC; Kraken spells it XBT. One grammar. */
export function pairForAsset(asset: string, quote = "USD"): string {
  const canon = canonicalPair(`${asset}/${quote}`);
  return canon?.id ?? `${asset}/${quote}`;
}

export async function buildSpotBoard(pairIds: readonly string[], now: number): Promise<SpotBoard> {
  const wanted = [...new Set(pairIds.map((p) => canonicalPair(p)?.id).filter((p): p is string => !!p))];
  const priceable: SpotMarket[] = [];
  const unpriceable: SpotUnpriceable[] = [];
  if (wanted.length === 0) return { readAt: now, priceable, unpriceable };

  let specs: Awaited<ReturnType<typeof assetPairs>>;
  try {
    specs = await assetPairs();
  } catch (e) {
    const reason = `Kraken's public pair list could not be read: ${e instanceof Error ? e.message : "no answer"}`;
    for (const pairId of wanted) unpriceable.push({ pairId, code: "no_feed", reason });
    await recordKrakenPublicHealth(false, reason);
    return { readAt: now, priceable, unpriceable };
  }

  for (const pairId of wanted) {
    const spec = specs.get(pairId);
    if (!spec) {
      unpriceable.push({
        pairId,
        code: "not_listed",
        reason: "Kraken does not list this pair for spot trading",
      });
      continue;
    }

    let top: Awaited<ReturnType<typeof ticker>>;
    let closes: number[];
    try {
      [top, closes] = await Promise.all([ticker(spec), ohlcCloses(spec, SPOT_INTERVAL_MINUTES)]);
    } catch (e) {
      unpriceable.push({
        pairId,
        code: "no_feed",
        reason: `${SPOT_REFUSAL_LABEL.no_feed}: Kraken's public ticker or candles did not answer (${e instanceof Error ? e.message.slice(0, 120) : "no answer"})`,
      });
      continue;
    }

    const result = assessSpot({
      pair: pairId,
      bid: top.bid,
      ask: top.ask,
      closes,
      sigma: realisedSigma(closes, BARS_PER_YEAR),
      barsPerYear: BARS_PER_YEAR,
    });
    if (!result.ok) {
      unpriceable.push({ pairId, code: result.code, reason: result.reason });
      continue;
    }
    let depthQuote: number | null = null;
    try {
      depthQuote = await bookDepthQuote(spec);
    } catch {
      depthQuote = null;
    }
    const volume24hQuote =
      top.volume24h !== null && top.vwap24h !== null ? top.volume24h * top.vwap24h : null;
    priceable.push({
      pairId,
      spec,
      assessment: result.assessment,
      liquidity: { bid: top.bid, ask: top.ask, volume24hQuote, depthQuote },
      rsi: rsi(closes, RSI_PERIOD),
    });
  }

  priceable.sort((a, b) => b.assessment.edgePoints - a.assessment.edgePoints);
  const feedFailures = unpriceable.filter((u) => u.code === "no_feed");
  await recordKrakenPublicHealth(
    feedFailures.length === 0,
    feedFailures.length === 0
      ? `priced ${priceable.length} of ${wanted.length} pairs; ${unpriceable.length} skipped for market reasons`
      : feedFailures.map((u) => `${u.pairId}: ${u.reason}`).join("; ").slice(0, 500),
  );
  return { readAt: now, priceable, unpriceable };
}

/** One row per board read under the "kraken_public" health source for the admin page. */
async function recordKrakenPublicHealth(ok: boolean, detail: string): Promise<void> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.from("system_events").insert({ source: "kraken_public", ok, detail: detail.slice(0, 500) });
  } catch {
    // Health is a record, never a gate: a failed write must not stop pricing.
  }
}

/**
 * What one unit of the pair could be SOLD for right now, in cents of quote.
 * The bid, not the ask: a holding is worth what a buyer is offering.
 */
export async function spotMarkCents(pairId: string): Promise<number | null> {
  if (!pairId) return null;
  const specs = await assetPairs();
  const spec = specs.get(pairId);
  if (!spec) return null;
  try {
    const top = await ticker(spec);
    return top.bid !== null && top.bid > 0 ? top.bid * 100 : null;
  } catch {
    return null;
  }
}

/** Fresh RSI(14) of the hourly closes for one pair, for the decision-time re-check. null = not read. */
export async function spotRsiFor(pairId: string): Promise<number | null> {
  try {
    const specs = await assetPairs();
    const spec = specs.get(pairId);
    if (!spec) return null;
    return rsi(await ohlcCloses(spec, SPOT_INTERVAL_MINUTES), RSI_PERIOD);
  } catch {
    return null;
  }
}

/** Fresh liquidity facts for one pair, for the decision-time re-check. */
export async function spotLiquidityFor(pairId: string): Promise<SpotLiquidity | null> {
  const specs = await assetPairs();
  const spec = specs.get(pairId);
  if (!spec) return null;
  try {
    const [top, depthQuote] = await Promise.all([ticker(spec), bookDepthQuote(spec).catch(() => null)]);
    return {
      bid: top.bid,
      ask: top.ask,
      volume24hQuote: top.volume24h !== null && top.vwap24h !== null ? top.volume24h * top.vwap24h : null,
      depthQuote,
    };
  } catch {
    return null;
  }
}
