import { z } from "zod";

import { DEFAULT_TAKER_RATE, KRAKEN_STARTER_TAKER_RATE } from "./fees";
import { MAX_PLAUSIBLE_SPOT_POINTS } from "./kraken";

/**
 * The facts and filters around the AI risk review. Pure: no I/O.
 *
 * The review is only as good as what it is told, so the product rules, the
 * units and the fee schedule are written here once, and every suggestion the
 * model returns passes `filterSuggestions` before a holder sees it.
 */

export const PRODUCT_RULES = [
  "Live spot is buy-only: no leverage, no margin, no live shorting. Shorts exist only as a paper strategy.",
  "Every position the app opens gets automatic exits from its rule: a stop-loss % below the fill (also placed as a native stop order at Kraken after the buy fills), a take-profit % above it, an optional trailing stop that only moves up, an optional max hold, and an optional RSI sell that only takes a profit after fees.",
  "Exits are checked every minute by the server and are never blocked by Pause, Stop or the kill switch; those block new entries only.",
  "Sells only ever close or trim positions the app opened, capped at the remaining quantity.",
  "Every order passes the Risk Supervisor (drawdown ceiling, edge floor) and the rule caps (stake, daily cap, open positions, per-coin and per-pair exposure, spread, volume, book depth) before it is placed.",
  "With Automatic on, the server places within those caps without asking; with it off, the holder approves each order.",
].join(" ");

export const UNITS_GLOSSARY: Record<string, string> = {
  spot_edge_floor_points: `Spot only: % distance of the price from its mean (the mean of the last N candles). 1.5 = 1.5%. Gaps above ${MAX_PLAUSIBLE_SPOT_POINTS}% are treated as bad data.`,
  edge_floor_points: "Prediction markets only: cents of edge on a $1 share. Not used on spot.",
  slippage_points: "Prediction markets only: widest book in cents. Not used on spot.",
  slippage_bps: "Spot: the price tolerance at decision time and the default max spread, in basis points (50 = 0.5%).",
  max_spread_bps: "Spot: widest bid-ask spread accepted, basis points. Blank = slippage_bps.",
  max_symbol_exposure_usd: "Most held in one coin, USD. Blank = one trade's stake (one position per coin).",
  max_bucket_exposure_usd: "Most held in one pair at one venue, USD. Blank = half the daily cap.",
  daily_cap_usd: "Most bought in one UTC day, USD. Live, it is never more than today's spend plus the free cash.",
  stop_loss_pct: "% below the fill price.",
  take_profit_pct: "% above the fill price; must clear fees on both sides plus slippage.",
  rsi_buy_below: "RSI at or below this is an extra way into a buy (0 = off).",
  rsi_sell_above: "RSI at or above this sells a position in profit after fees (100 = off).",
};

export const FEE_SCHEDULE = {
  kraken: {
    takerPerSidePct: KRAKEN_STARTER_TAKER_RATE * 100,
    makerPerSidePct: 0.25,
    appEstimatePerSidePct: DEFAULT_TAKER_RATE * 100,
    note: "Kraken Pro starter tier. Real fills record the fee Kraken reported; the app's pre-trade estimate uses the lower rate, and the take-profit check uses the higher one.",
  },
  robinhood: { commissionPct: 0, note: "No commission; the cost is in the spread." },
} as const;

/** One cap refusal, sorted into a reason a holder can act on. */
export function refusalReason(detail: string): string {
  const d = detail.trim();
  const field = /^([a-z_0-9/]+) blocked:/.exec(d);
  if (field) return field[1]!;
  const sup = /^supervisor refused: ([a-z_]+)/.exec(d);
  if (sup) return sup[1]!;
  if (d.startsWith("pair not permitted")) return "pair_not_on_allowlist";
  if (d.startsWith("pre-flight rejected")) return "venue_preflight";
  if (d.startsWith("stand aside")) return "stand_aside";
  if (/minimum|too small|below .* order/i.test(d)) return "order_size";
  if (/cash|funds|balance/i.test(d)) return "funds";
  if (/key cannot/i.test(d)) return "key_permissions";
  return "other";
}

export function refusalBreakdown(rows: readonly { readonly detail: string; readonly ruleIndex: number | null }[]): { rule: number | null; reason: string; count: number }[] {
  const m = new Map<string, { rule: number | null; reason: string; count: number }>();
  for (const r of rows) {
    const reason = refusalReason(r.detail);
    const rule = r.ruleIndex === null ? null : r.ruleIndex + 1;
    const key = `${rule}|${reason}`;
    const cur = m.get(key) ?? { rule, reason, count: 0 };
    cur.count += 1;
    m.set(key, cur);
  }
  return [...m.values()].sort((a, b) => b.count - a.count);
}

/* ---------------------------------------------------- suggestion filter */

export interface Suggestion {
  readonly setting: string;
  readonly current: string;
  readonly suggested: string;
  readonly why: string;
  readonly expectedEffect: string;
}

export type SuggestionLabel = "holder choice" | "applied by the app";

export interface SuggestionContext {
  /** The reviewed strategy's rules as stored (spot or prediction fields). */
  readonly rules: readonly Record<string, unknown>[];
  /** True when the holder confirmed Automatic through Go live. */
  readonly automatic: boolean | null;
  readonly liveEnabled: boolean | null;
  /** Spot strategy: prediction-market fields do not apply. */
  readonly spot: boolean;
}

export interface FilteredSuggestions {
  readonly kept: (Suggestion & { readonly label: SuggestionLabel })[];
  readonly dropped: (Suggestion & { readonly reason: string })[];
}

const PREDICTION_ONLY = new Set(["edge_floor_points", "slippage_points", "direction", "outcome", "min_days", "max_days", "max_shares"]);
/** Settings the app already enforces on its own: a suggestion about them is labelled, not applied. */
const APP_ENFORCED = new Set(["max_symbol_exposure_usd"]);

const keyOf = (setting: string): string => {
  const s = setting.toLowerCase().trim();
  const m = /([a-z][a-z0-9_]*_[a-z0-9_]+|automatic|autonomous)/.exec(s);
  return m ? m[1]! : s;
};

const numberIn = (text: string): number | null => {
  const m = /-?\d+(?:\.\d+)?/.exec(text.replace(/,/g, ""));
  return m ? Number(m[0]) : null;
};

const isOff = (text: string) => /\b(false|off|disable|disabled|manual|no|approve each|holder approves)\b/i.test(text);

/**
 * Drop suggestions that mix units, overturn a choice the holder confirmed in
 * Go live, or restate what is already in place; label the rest. Deterministic.
 */
export function filterSuggestions(list: readonly Suggestion[], ctx: SuggestionContext): FilteredSuggestions {
  const kept: (Suggestion & { label: SuggestionLabel })[] = [];
  const dropped: (Suggestion & { reason: string })[] = [];
  const rule = ctx.rules[0] ?? {};
  for (const s of list) {
    const key = keyOf(s.setting);
    const suggestedN = numberIn(s.suggested);

    if (ctx.spot && PREDICTION_ONLY.has(key)) {
      dropped.push({ ...s, reason: `${key} is a prediction-market field and is not used on spot` });
      continue;
    }
    if (key === "spot_edge_floor_points" && suggestedN !== null) {
      const current = numberIn(String(rule["spot_edge_floor_points"] ?? "")) ?? null;
      const predictionFloor = numberIn(String(rule["edge_floor_points"] ?? "")) ?? null;
      const mixed =
        /\b(pt|pts|points?|cents?)\b/i.test(s.suggested) ||
        suggestedN > MAX_PLAUSIBLE_SPOT_POINTS ||
        (predictionFloor !== null && suggestedN === predictionFloor && current !== null && current !== predictionFloor) ||
        (current !== null && current > 0 && suggestedN >= current * 4);
      if (mixed) {
        dropped.push({ ...s, reason: "unit mix-up: spot_edge_floor_points is a % distance from the mean, not prediction-market points" });
        continue;
      }
    }
    if ((key === "automatic" || key === "autonomous" || /automatic|autonomous|approval/i.test(s.setting)) && ctx.automatic === true && isOff(s.suggested)) {
      dropped.push({ ...s, reason: "the holder confirmed Automatic in Go live; switching it off is the holder's call, not a review finding" });
      continue;
    }
    if (/live_enabled|go paper|paper mode/i.test(s.setting) && ctx.liveEnabled === true && isOff(s.suggested)) {
      dropped.push({ ...s, reason: "the holder confirmed live trading in Go live" });
      continue;
    }
    const actual = rule[key];
    const actualN = typeof actual === "number" ? actual : null;
    if (
      s.suggested.trim().toLowerCase() === s.current.trim().toLowerCase() ||
      (suggestedN !== null && actualN !== null && Math.abs(suggestedN - actualN) < 1e-9)
    ) {
      dropped.push({ ...s, reason: "already in place: it restates the current value" });
      continue;
    }
    if (APP_ENFORCED.has(key)) {
      const stake = typeof rule["max_stake_usd"] === "number" ? (rule["max_stake_usd"] as number) : null;
      if (actual === null && stake !== null && suggestedN !== null && suggestedN >= stake) {
        dropped.push({ ...s, reason: `already in place: a blank per-coin cap is one trade's stake ($${stake})` });
        continue;
      }
      kept.push({ ...s, label: "applied by the app" });
      continue;
    }
    kept.push({ ...s, label: "holder choice" });
  }
  return { kept, dropped };
}

/* ------------------------------------------------------- stored review */

/** The default review model; the model actually called comes from `resolveGptModel` and is stored on each review. */
export { DEFAULT_GPT_MODEL as MODEL } from "@/domain/ai-model";

export const reviewSchema = z.object({
  exposureSummary: z.string().min(1),
  risks: z.array(
    z.object({
      title: z.string(),
      severity: z.enum(["low", "medium", "high"]),
      evidence: z.string(),
    }),
  ),
  adjustments: z.array(
    z.object({
      setting: z.string(),
      current: z.string(),
      suggested: z.string(),
      why: z.string(),
      expectedEffect: z.string(),
      /** Set by the deterministic filter: only "holder choice" gets an Apply button. */
      label: z.enum(["holder choice", "applied by the app"]).optional(),
    }),
  ),
  dataGaps: z.array(z.string()),
  /** Suggestions the filter removed, with the reason. */
  dropped: z
    .array(z.object({ setting: z.string(), current: z.string(), suggested: z.string(), why: z.string(), expectedEffect: z.string(), reason: z.string() }))
    .default([]),
});
export type RiskReview = z.infer<typeof reviewSchema>;

type Filter = typeof filterSuggestions;
type Ctx = SuggestionContext;

export function contextFromSummary(summary: unknown): Ctx {
  const s = (summary ?? {}) as { strategy?: { rules?: unknown; kind?: string } | null; account?: { automatic?: boolean | null; liveEnabled?: boolean | null } };
  const rules = Array.isArray(s.strategy?.rules) ? (s.strategy!.rules as Record<string, unknown>[]) : [];
  return { rules, automatic: s.account?.automatic ?? null, liveEnabled: s.account?.liveEnabled ?? null, spot: true };
}

export function applyFilter(review: RiskReview, ctx: Ctx, filter: Filter): RiskReview {
  const out = filter(review.adjustments, ctx);
  return { ...review, adjustments: out.kept, dropped: [...review.dropped, ...out.dropped] };
}

const ORDER_KEYS = new Set(["orderId", "tradeId", "order_id", "venue_order_id", "txid", "userref", "address", "email", "approval_email", "positionId", "proposalId"]);

export function scrub(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(scrub);
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v)) if (!ORDER_KEYS.has(k)) out[k] = scrub(val);
    return out;
  }
  if (typeof v === "string") return v.replace(/0x[a-fA-F0-9]{40}/g, "[address]").replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email]");
  return v;
}


/* ---------------------------------------------------- number formatting */

const QTY_KEY = /(^|_)(size|qty|volume|shares)$|Qty$|Size$|Volume$|filled_size|remaining/i;

/**
 * Round every number the review sends or shows: money and other figures to 2
 * decimals (cents), except coin quantities, which keep 6 significant digits so
 * a 0.00007082 BTC position never reads as 0. Strings get the same treatment
 * through `tidyNumbersInText`.
 */
export function roundForReview(v: unknown, key = ""): unknown {
  if (Array.isArray(v)) return v.map((x) => roundForReview(x, key));
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v)) out[k] = roundForReview(val, k);
    return out;
  }
  if (typeof v === "number" && Number.isFinite(v) && !Number.isInteger(v)) {
    if (QTY_KEY.test(key) && Math.abs(v) < 1) return Number(v.toPrecision(6));
    return Math.round(v * 100) / 100;
  }
  if (typeof v === "string") return tidyNumbersInText(v);
  return v;
}

/**
 * "$27.94422069242" -> "$27.94", "1.5082185435669735" -> "1.51". Numbers under
 * 1 without a $ keep their digits (they are usually coin quantities); ids and
 * dates are left alone because they have no long decimal tail.
 */
export function tidyNumbersInText(s: string): string {
  return s.replace(/(\$)?(-?\d+)\.(\d{3,})\b(%?)/g, (m, dollar: string | undefined, int: string, frac: string, pct: string) => {
    const n = Number(`${int}.${frac}`);
    if (!Number.isFinite(n)) return m;
    if (dollar) return `$${n.toFixed(2)}${pct}`;
    if (pct || Math.abs(n) >= 1) return `${n.toFixed(2)}${pct}`;
    return m;
  });
}

/** Every text field of a review, tidied: used on new reviews and when an older one is shown. */
export function tidyReview<T extends { exposureSummary: string; risks: { title: string; evidence: string }[]; adjustments: { current: string; suggested: string; why: string; expectedEffect: string }[]; dataGaps: string[]; dropped?: { current: string; suggested: string; why: string; expectedEffect: string; reason: string }[] }>(r: T): T {
  const t = tidyNumbersInText;
  return {
    ...r,
    exposureSummary: t(r.exposureSummary),
    risks: r.risks.map((x) => ({ ...x, title: t(x.title), evidence: t(x.evidence) })),
    adjustments: r.adjustments.map((x) => ({ ...x, current: t(x.current), suggested: t(x.suggested), why: t(x.why), expectedEffect: t(x.expectedEffect) })),
    dataGaps: r.dataGaps.map(t),
    ...(r.dropped ? { dropped: r.dropped.map((x) => ({ ...x, current: t(x.current), suggested: t(x.suggested), why: t(x.why), expectedEffect: t(x.expectedEffect), reason: t(x.reason) })) } : {}),
  };
}

/** The fee schedule the review reads: the holder's own Kraken tier when it was read. */
export function feeScheduleFor(tier: { takerPct: number; makerPct: number | null; readAtIso: string; volume30dUsd: number | null } | null) {
  if (!tier) return FEE_SCHEDULE;
  return {
    ...FEE_SCHEDULE,
    kraken: {
      takerPerSidePct: tier.takerPct,
      makerPerSidePct: tier.makerPct,
      appEstimatePerSidePct: tier.takerPct,
      thirtyDayVolumeUsd: tier.volume30dUsd,
      note: `The holder's own Kraken fee tier, read from Kraken TradeVolume at ${tier.readAtIso}. A resting limit order that fills later pays the maker rate; an order that fills at once, and every triggered stop-loss (it executes as a market order), pays the taker rate. Fees are charged in the quote currency. Sizing, the take-profit check and the risk budget use the taker rate.`,
    },
  };
}
