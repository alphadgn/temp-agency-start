import {
  assessSpot,
  canonicalPair,
  SPOT_REFUSAL_LABEL,
  type PairSpec,
  type SpotAssessment,
  type SpotRefusal,
} from "@/domain/kraken";
import { assetPairs, ohlcCloses, realisedSigma, ticker } from "@/lib/kraken.server";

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

  const specs = await assetPairs();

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
    } catch {
      unpriceable.push({ pairId, code: "no_feed", reason: SPOT_REFUSAL_LABEL.no_feed });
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
    priceable.push({ pairId, spec, assessment: result.assessment });
  }

  priceable.sort((a, b) => b.assessment.edgePoints - a.assessment.edgePoints);
  return { readAt: now, priceable, unpriceable };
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
