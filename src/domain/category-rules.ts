import { LIVE_MAX_LEVERAGE, PERPS_VENUE_LABEL } from "./live-route";
import { HOUSE_STOP_LOSS_PCT } from "./presets";
import { rulesStopProblem, type RuleStopFields } from "./stop-required";

/**
 * One rule set per trading category. Pure, no I/O.
 *
 * Each category owns its stop policy, leverage, shorting, sizing and the rule
 * fields it accepts. A strategy is checked against its own category only, so
 * no category's values leak into another's (a prediction-market rule cannot
 * carry a stop-loss; a spot rule cannot carry leverage).
 */

export type TradingCategoryId = "crypto_spot" | "perps" | "futures" | "metals" | "energy" | "indices" | "options" | "prediction";

export interface CategoryRuleSet {
  readonly id: TradingCategoryId;
  readonly label: string;
  /** What is traded, in plain words. */
  readonly instrument: string;
  /** "required": every rule and trade has a stop. "none": stops are not used in this category. */
  readonly stop: "required" | "none";
  /** The default stop % for this category's house rules, or null when it has none. */
  readonly houseStopPct: number | null;
  readonly maxLeverage: number;
  readonly shorting: "never" | "paper_only" | "acknowledged";
  readonly sizing: "stake_within_risk_budget" | "fractional_kelly_within_risk_budget";
  readonly maxLoss: string;
  /** Rule fields this category refuses when set (they belong to another category). */
  readonly refusedRuleFields: readonly string[];
  /** Entry and exit rules, in plain words. */
  readonly rules: readonly string[];
  /** Whether any connected venue trades this category today. */
  readonly offered: boolean;
}

const SPOT_EXIT_FIELDS = ["stop_loss_pct", "take_profit_pct", "trailing_stop_pct", "max_hold_hours", "rsi_sell_above"] as const;

export const CATEGORY_RULE_SETS: readonly CategoryRuleSet[] = [
  {
    id: "crypto_spot",
    label: "Crypto spot",
    instrument: "Spot coins (BTC, ETH, SOL), long only",
    stop: "required",
    houseStopPct: HOUSE_STOP_LOSS_PCT,
    maxLeverage: 1,
    shorting: "paper_only",
    sizing: "stake_within_risk_budget",
    maxLoss: "the cost of the position",
    refusedRuleFields: [],
    rules: [
      "Buy-only on live venues; Short exists on paper only",
      `Every rule and trade has a stop-loss or trailing stop (house stop ${HOUSE_STOP_LOSS_PCT}%)`,
      "Native venue stop placed after each live fill",
      "Fixed stake inside the account risk budget",
    ],
    offered: true,
  },
  {
    id: "perps",
    label: "Perps",
    instrument: PERPS_VENUE_LABEL,
    stop: "required",
    houseStopPct: null,
    maxLeverage: LIVE_MAX_LEVERAGE,
    shorting: "acknowledged",
    sizing: "stake_within_risk_budget",
    maxLoss: "the isolated margin of the position",
    refusedRuleFields: [],
    rules: [`Leverage at most ${LIVE_MAX_LEVERAGE}x, isolated margin`, "ATR stop placed well inside the liquidation price", "Funding and liquidation guards", "Go live needs the explicit acknowledgments"],
    offered: true,
  },
  {
    id: "futures",
    label: "Futures",
    instrument: "Dated futures",
    stop: "required",
    houseStopPct: null,
    maxLeverage: 1,
    shorting: "never",
    sizing: "stake_within_risk_budget",
    maxLoss: "not defined: no venue is connected",
    refusedRuleFields: [],
    rules: ["No connected venue offers dated futures: nothing can be saved or armed"],
    offered: false,
  },
  {
    id: "metals",
    label: "Metals",
    instrument: "Gold, silver and other metals",
    stop: "required",
    houseStopPct: null,
    maxLeverage: LIVE_MAX_LEVERAGE,
    shorting: "acknowledged",
    sizing: "stake_within_risk_budget",
    maxLoss: "the isolated margin of the position",
    refusedRuleFields: [],
    rules: ["Trend and mean reversion on perps", "ATR stop well inside liquidation", `Leverage at most ${LIVE_MAX_LEVERAGE}x, isolated margin`],
    offered: false,
  },
  {
    id: "energy",
    label: "Energy and commodities",
    instrument: "WTI oil",
    stop: "required",
    houseStopPct: null,
    maxLeverage: LIVE_MAX_LEVERAGE,
    shorting: "acknowledged",
    sizing: "stake_within_risk_budget",
    maxLoss: "the isolated margin of the position",
    refusedRuleFields: [],
    rules: ["Trend and mean reversion on perps", "ATR stop well inside liquidation", `Leverage at most ${LIVE_MAX_LEVERAGE}x, isolated margin`],
    offered: false,
  },
  {
    id: "indices",
    label: "Indices",
    instrument: "US Tech 100 and US Large Cap",
    stop: "required",
    houseStopPct: null,
    maxLeverage: LIVE_MAX_LEVERAGE,
    shorting: "acknowledged",
    sizing: "stake_within_risk_budget",
    maxLoss: "the isolated margin of the position",
    refusedRuleFields: [],
    rules: ["Trend and mean reversion on perps", "ATR stop well inside liquidation", `Leverage at most ${LIVE_MAX_LEVERAGE}x, isolated margin`],
    offered: false,
  },
  {
    id: "options",
    label: "Options",
    instrument: "Options",
    stop: "required",
    houseStopPct: null,
    maxLeverage: 1,
    shorting: "never",
    sizing: "stake_within_risk_budget",
    maxLoss: "not defined: no venue is connected",
    refusedRuleFields: [],
    rules: ["No connected venue offers options orders (Deribit options are read as data only): nothing can be saved or armed"],
    offered: false,
  },
  {
    id: "prediction",
    label: "Prediction markets",
    instrument: "Binary YES/NO event contracts (Kalshi, Polymarket)",
    stop: "none",
    houseStopPct: null,
    maxLeverage: 1,
    shorting: "never",
    sizing: "fractional_kelly_within_risk_budget",
    maxLoss: "the premium paid",
    refusedRuleFields: [...SPOT_EXIT_FIELDS, "spot_edge_floor_points", "spot_entry", "rsi_buy_below"],
    rules: [
      "A binary YES/NO contract bought at 1 to 99c",
      "Pays $1 if the outcome happens and $0 if not, settled by the source its rules name",
      "Max loss = premium paid",
      "May be sold on the book before settlement; no stop-loss",
      "Edge = model probability - price - fee (round up 0.07 x C x P x (1 - P)) - spread",
      "Size by fractional Kelly within the risk budget",
      "Entries only on markets still open, with time left to resolution",
    ],
    offered: true,
  },
];

export function categoryRuleSet(id: TradingCategoryId): CategoryRuleSet {
  return CATEGORY_RULE_SETS.find((c) => c.id === id)!;
}

/** The rule set for an asset group page (Strategy menu category). Crypto pages hold spot rules. */
export function categoryForGroup(group: string | null | undefined): TradingCategoryId {
  switch (group) {
    case "metals":
      return "metals";
    case "energy":
      return "energy";
    case "indices":
      return "indices";
    case "prediction":
      return "prediction";
    default:
      return "crypto_spot";
  }
}

/** The category a stored strategy row belongs to. */
export function categoryOfStrategy(kind: string | null | undefined, params: unknown): TradingCategoryId {
  const group = (params as { category?: unknown } | null)?.category;
  if (typeof group === "string") return categoryForGroup(group);
  if (kind === "perps") return "perps";
  if (kind === "event_edge") return "prediction";
  return "crypto_spot";
}

/** True when this category refuses a stop-loss. */
export function categoryUsesStops(id: TradingCategoryId): boolean {
  return categoryRuleSet(id).stop === "required";
}

type CheckedRule = RuleStopFields & { readonly asset?: string } & Record<string, unknown>;

/**
 * Checks rules against their category's rule set only. Returns the first
 * problem in words, or null. Spot/perps: every rule needs a stop. Prediction
 * markets: no rule may carry a stop or any other spot-only field.
 */
export function categoryRulesProblem(id: TradingCategoryId, rules: readonly CheckedRule[]): string | null {
  const set = categoryRuleSet(id);
  if (!set.offered) return `Not saved: no connected venue trades ${set.label.toLowerCase()} yet.`;
  for (const [i, r] of rules.entries()) {
    for (const field of set.refusedRuleFields) {
      const v = r[field];
      if (v !== null && v !== undefined && v !== "") {
        const asset = r.asset ? ` (${r.asset})` : "";
        return `Not saved: rule ${i + 1}${asset} sets ${field}, which ${set.label} do not use${field === "stop_loss_pct" || field === "trailing_stop_pct" ? ": prediction markets never use a stop-loss, the most a contract can lose is the premium paid" : ""}.`;
      }
    }
  }
  if (set.stop === "required") return rulesStopProblem(rules);
  return null;
}
