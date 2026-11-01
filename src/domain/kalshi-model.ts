import { kalshiTakerFee, priceEventMarket } from "./kalshi-event-edge";
import { predict, type LogisticModel } from "./entry-model";

/**
 * Features of one Kalshi quote for the prediction-market entry model. Pure.
 * The training script and the paper tournament both build rows here, so a
 * live decision reads exactly what the model was trained on.
 */

export const KALSHI_MODEL_FEATURES = ["model_edge", "price", "spread", "hours_left", "z_strike", "sigma", "side_yes", "is_between", "hour_sin", "hour_cos", "dow_sin", "dow_cos"] as const;

export interface KalshiQuoteInput {
  readonly strikeType: string;
  readonly floor: number | null;
  readonly cap: number | null;
  /** YES bid and ask, dollars (0-1). */
  readonly bid: number;
  readonly ask: number;
  /** Quote time and market close, ms. */
  readonly ts: number;
  readonly closeMs: number;
  /** Last closed hourly spot close and annualised hourly vol at the quote. */
  readonly spot: number;
  readonly sigma: number;
  readonly feeMultiplier: number;
}

export interface KalshiSample {
  readonly side: "yes" | "no";
  /** Price paid for the chosen side, dollars. */
  readonly price: number;
  readonly pYes: number;
  readonly f: Record<(typeof KALSHI_MODEL_FEATURES)[number], number>;
}

/** Null when the quote is unusable (no two-sided market, outside 1-24h, unpriceable). */
export function kalshiSample(q: KalshiQuoteInput): KalshiSample | null {
  if (!(q.bid > 0 && q.ask < 1 && q.ask > q.bid)) return null;
  const hl = (q.closeMs - q.ts) / 3_600_000;
  if (hl < 1 || hl > 24 || !(q.sigma > 0) || !(q.spot > 0)) return null;
  const pYes = priceEventMarket({ strikeType: q.strikeType, floor: q.floor, cap: q.cap }, q.spot, q.sigma, hl);
  if (pYes === null) return null;
  const feeY = kalshiTakerFee(q.ask, 1, q.feeMultiplier), feeN = kalshiTakerFee(1 - q.bid, 1, q.feeMultiplier);
  const eY = pYes - q.ask - feeY, eN = 1 - pYes - (1 - q.bid) - feeN;
  const yes = eY >= eN;
  const price = Math.round((yes ? q.ask : 1 - q.bid) * 10_000) / 10_000;
  const strike = q.strikeType === "less" ? q.cap : q.floor;
  const d = new Date(q.ts);
  return {
    side: yes ? "yes" : "no",
    price,
    pYes,
    f: {
      model_edge: yes ? eY : eN,
      price,
      spread: q.ask - q.bid,
      hours_left: hl,
      z_strike: strike ? Math.log(q.spot / strike) / (q.sigma * Math.sqrt(hl / 8760)) : 0,
      sigma: q.sigma,
      side_yes: yes ? 1 : 0,
      is_between: q.strikeType === "between" ? 1 : 0,
      hour_sin: Math.sin((2 * Math.PI * d.getUTCHours()) / 24),
      hour_cos: Math.cos((2 * Math.PI * d.getUTCHours()) / 24),
      dow_sin: Math.sin((2 * Math.PI * d.getUTCDay()) / 7),
      dow_cos: Math.cos((2 * Math.PI * d.getUTCDay()) / 7),
    },
  };
}

export interface KalshiServingModel extends LogisticModel {
  /** Minimum expected value per $1 (P(win) - price - fee per contract), chosen on training data only. */
  readonly threshold: number;
  readonly trainedFrom: string;
  readonly trainedTo: string;
  readonly samples: number;
}

/** P(win) for the chosen side and the expected value per contract the threshold is applied to. */
export function kalshiScore(m: KalshiServingModel, s: KalshiSample): { pWin: number; ev: number; take: boolean } {
  const pWin = predict(m, KALSHI_MODEL_FEATURES.map((k) => s.f[k]));
  const ev = pWin - s.price - kalshiTakerFee(s.price, 1);
  return { pWin, ev, take: ev >= m.threshold };
}

/** Best YES bid/ask and the contracts resting at each ask, from Kalshi's public order book (bids on both sides). */
export function kalshiTopOfBook(book: { readonly yes: readonly (readonly [number, number])[]; readonly no: readonly (readonly [number, number])[] }): {
  bid: number | null; ask: number | null; yesAskDepth: number; noAskDepth: number;
} {
  const best = (xs: readonly (readonly [number, number])[]) => xs.reduce<readonly [number, number] | null>((a, x) => (x[1] > 0 && (a === null || x[0] > a[0]) ? x : a), null);
  const y = best(book.yes), n = best(book.no);
  return {
    bid: y ? y[0] : null,
    ask: n ? Math.round((1 - n[0]) * 10_000) / 10_000 : null,
    // Buying YES lifts the best NO bid; buying NO lifts the best YES bid.
    yesAskDepth: n ? n[1] : 0,
    noAskDepth: y ? y[1] : 0,
  };
}
