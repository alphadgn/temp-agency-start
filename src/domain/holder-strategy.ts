import { z } from "zod";
import { evaluateLiveRoute, LIVE_MAX_LEVERAGE } from "@/domain/live-route";
import { categoryRulesProblem } from "@/domain/category-rules";
import { takeProfitShortfall } from "@/domain/fees";
import { shortParamsSchema } from "@/domain/short";
import { strategyRuleSchema, type StrategyRule } from "@/domain/strategy";
import {
  tradingTypeLabel,
  tradingTypeSchema,
  toLiveRouteType,
  readStoredType,
  readStoredVenue,
  type TradingTypeId,
} from "@/domain/trading-types";

/**
 * Account Strategy builder. Objective, then venue, then the limits the desk
 * uses. Official MCP paths and Kalshi stay visible and locked. They are not
 * mapped onto the direct Kraken or Robinhood connections.
 */

export const DESK_PATH_COPY =
  "The desk uses the saved strategy and risk limits. This path is how the trade is sent.";
export const LIVE_OFF_NOTE = "Live trading is off.";
export const THINK_TANK_QC_PASSED = false;
export const THINK_TANK_NOTE = "Think Tank Strategy can be opened, but no setup has passed QC yet.";
export const PAPER_ARM_NOTE =
  "Paper wires this setup to the scheduler and the paper engine. It does not open Hire.";
export const WALLET_ARM_NOTE =
  "User Wallet stays fully manual. Arming it does not point the spot scheduler at this path and does not place an order.";
/** Slippage stored on a builder rule. The take-profit must clear this plus fees. */
export const BUILDER_SLIPPAGE_BPS = 50;

export const OBJECTIVE_CHOICES = [
  { id: "think_tank", label: "Think Tank" },
  { id: "user", label: "User Strategy" },
  { id: "saved", label: "Saved setup" },
] as const;

export type ObjectiveId = (typeof OBJECTIVE_CHOICES)[number]["id"];

export const VENUE_PATHS = [
  { id: "kraken", label: "Kraken", detail: "existing Direct API path", selectable: true },
  { id: "robinhood", label: "Robinhood", detail: "existing stored-key path", selectable: true },
  { id: "wallet", label: "User Wallet", detail: "stays fully manual", selectable: true },
  {
    id: "kraken_mcp",
    label: "Official Kraken MCP",
    detail: "Coming later",
    selectable: false,
  },
  {
    id: "robinhood_mcp",
    label: "Official Robinhood MCP",
    detail: "Coming later",
    selectable: false,
  },
  {
    id: "kalshi",
    label: "Kalshi live trading",
    detail: "Coming later",
    selectable: false,
  },
] as const;

export type VenuePathId = (typeof VENUE_PATHS)[number]["id"];
export type SelectableVenue = "kraken" | "robinhood" | "wallet";

const positiveText = z
  .string()
  .refine((v) => Number.isFinite(Number(v)) && Number(v) > 0, "A positive number is required.");
const wholeText = positiveText.refine(
  (v) => Number.isInteger(Number(v)),
  "A whole number is required.",
);

export const spotLimitsSchema = z.object({
  asset: z.enum(["BTC", "ETH", "SOL"]),
  direction: z.enum(["long", "short"]),
  entry: z.object({
    logic: z.enum(["rsi", "mean", "breakout"]),
    rsi: z.string(),
    candle: z.enum(["15m", "1h", "4h"]),
    lookback: wholeText.refine(
      (v) => Number(v) >= 5 && Number(v) <= 700,
      "Lookback must be 5 to 700 candles.",
    ),
  }),
  size: z.object({ stake: positiveText, dailyCap: positiveText, maxOpen: wholeText }),
  exits: z.object({ tp: positiveText, sl: positiveText, trail: positiveText, hold: positiveText }),
});

export const walletSetupSchema = z.object({
  asset: z.string().min(1).max(80),
  direction: z.enum(["long", "short"]),
  chain: z.enum(["robinhood_chain", "ethereum", "base", "arbitrum"]),
  type: tradingTypeSchema,
  entry: z.object({
    logic: z.enum(["rsi", "mean", "breakout"]),
    rsi: z.string(),
    candle: z.enum(["1m", "5m", "15m", "1h", "4h", "1d"]),
    lookback: positiveText,
  }),
  size: z.object({
    stake: positiveText,
    dailyCap: positiveText,
    maxOpen: positiveText,
    leverage: positiveText,
  }),
  exits: z.object({ tp: positiveText, sl: positiveText, trail: positiveText, hold: positiveText }),
});

export type SpotLimits = z.infer<typeof spotLimitsSchema>;
export type WalletSetup = z.infer<typeof walletSetupSchema>;

export const holderStrategySchema = z
  .object({
    source: z.literal("user"),
    objective: z.literal("user").default("user"),
    strategyId: z.string().max(128),
    through: z.enum(["kraken", "robinhood", "wallet"]),
    tradingType: tradingTypeSchema.nullable().optional(),
    limits: spotLimitsSchema.nullable().default(null),
    wallet: walletSetupSchema.nullable().default(null),
  })
  .superRefine((v, c) => {
    if (v.through === "wallet") {
      if (v.limits)
        c.addIssue({
          code: "custom",
          message:
            "Chain and trading type stay on User Wallet. Kraken and Robinhood limits do not apply here.",
        });
      if (!v.wallet) {
        c.addIssue({ code: "custom", message: "Wallet settings are required." });
        return;
      }
      const w = v.wallet;
      const liveType = toLiveRouteType(w.type);
      if (!liveType) {
        const leverage = Number(w.size.leverage);
        if (!Number.isFinite(leverage) || leverage < 1 || leverage > LIVE_MAX_LEVERAGE)
          c.addIssue({
            code: "custom",
            message: `Leverage must be from 1x to ${LIVE_MAX_LEVERAGE}x.`,
          });
      } else {
        const gate = evaluateLiveRoute({
          mode: "wallet",
          chain: w.chain,
          type: liveType,
          leverage: Number(w.size.leverage),
          country: null,
          tradingState: "running",
        });
        for (const reason of gate.reasons.filter((r) => !r.startsWith("Location unknown:")))
          c.addIssue({ code: "custom", message: reason });
      }
      if (Number(w.size.dailyCap) < Number(w.size.stake))
        c.addIssue({ code: "custom", message: "Daily cap must cover a stake." });
      if (!Number.isInteger(Number(w.size.maxOpen)))
        c.addIssue({ code: "custom", message: "Open positions must be a whole number." });
      if (w.entry.logic === "rsi" && !(Number(w.entry.rsi) > 0 && Number(w.entry.rsi) < 100))
        c.addIssue({ code: "custom", message: "RSI must be between 0 and 100." });
      return;
    }
    if (v.wallet)
      c.addIssue({ code: "custom", message: "Chain and trading type are wallet-only fields." });
    if (v.tradingType && v.tradingType !== "crypto_spot")
      c.addIssue({ code: "custom", message: "Pick an available trading type." });
    if (!v.limits) {
      c.addIssue({ code: "custom", message: "Strategy and risk limits are required." });
      return;
    }
    const limits = v.limits;
    if (Number(limits.size.dailyCap) < Number(limits.size.stake))
      c.addIssue({ code: "custom", message: "Daily cap must cover a stake." });
    if (
      limits.entry.logic === "rsi" &&
      !(Number(limits.entry.rsi) > 0 && Number(limits.entry.rsi) < 100)
    )
      c.addIssue({ code: "custom", message: "RSI must be between 0 and 100." });
    if (
      limits.direction === "short" &&
      limits.entry.logic === "rsi" &&
      !(Number(limits.entry.rsi) >= 50 && Number(limits.entry.rsi) <= 100)
    ) {
      c.addIssue({ code: "custom", message: "A short RSI entry must be from 50 to 100." });
    }
    if (limits.direction === "short" && Number(limits.exits.hold) > 24 * 30)
      c.addIssue({ code: "custom", message: "A short hold is at most 30 days." });
    if (limits.direction === "short" && Number(limits.size.stake) > 10_000)
      c.addIssue({ code: "custom", message: "A short stake is at most $10,000." });
    const shortfall = takeProfitShortfall(Number(limits.exits.tp), BUILDER_SLIPPAGE_BPS);
    if (shortfall) c.addIssue({ code: "custom", message: shortfall });
  });

export type HolderStrategy = z.infer<typeof holderStrategySchema>;

/**
 * Direct venues only. Official MCP paths are not rewritten onto Kraken or
 * Robinhood, so a locked path cannot fall through to the REST desks.
 */
export function underlyingVenue(id: string): SelectableVenue | null {
  return venueSelectable(id) ? id : null;
}

export function venueById(id: string) {
  return VENUE_PATHS.find((v) => v.id === id) ?? null;
}

export function venueSelectable(id: string): id is SelectableVenue {
  return id === "kraken" || id === "robinhood" || id === "wallet";
}

/** Greyed paths, Think Tank before QC, interns and non-holders cannot arm. */
export function armBlocker(input: {
  through: string;
  holder: boolean;
  analystOrHigher: boolean;
}): string | null {
  if (!venueSelectable(input.through))
    return "This path stays visible and cannot be armed until it is available.";
  if (!input.holder) return "A holder with at least one TEMP is required.";
  if (!input.analystOrHigher)
    return "Interns and non-holders cannot arm. An Analyst-or-higher agent held now is required.";
  return null;
}

const CANDLE_MINUTES = { "15m": 15, "1h": 60, "4h": 240 } as const;

export interface PaperStrategyRow {
  readonly name: string;
  readonly kind: "reentry" | "short";
  readonly source: "account";
  readonly raw_text: string;
  readonly params: Record<string, unknown>;
}

export type DeskPlan =
  | { ok: true; wire: "wallet_manual" }
  | { ok: true; wire: "paper_scheduler"; venue: "kraken" | "robinhood"; row: PaperStrategyRow }
  | { ok: false; reason: string };

/** The saved account setup, as a paper strategy the existing desk can run. */
export function deskPlan(setup: HolderStrategy): DeskPlan {
  if (setup.through === "wallet") return { ok: true, wire: "wallet_manual" };
  if (setup.tradingType && setup.tradingType !== "crypto_spot")
    return { ok: false, reason: "Pick an available trading type." };
  const limits = setup.limits;
  if (!limits) return { ok: false, reason: "Strategy and risk limits are required." };
  const minutes = CANDLE_MINUTES[limits.entry.candle];
  const lookback = Number(limits.entry.lookback);
  const meanHours = (lookback * minutes) / 60;
  const venue = setup.through;
  const name = `Account ${limits.asset} ${limits.direction}`;
  const raw_text = `${DESK_PATH_COPY} ${venue === "kraken" ? "Kraken" : "Robinhood"} is how the trade is sent.`;
  if (limits.direction === "short") {
    const parsed = shortParamsSchema.safeParse({
      assets: [limits.asset],
      quote: "USDC",
      entry_pct: 1.5,
      rsi_enter_above: limits.entry.logic === "rsi" ? Number(limits.entry.rsi) : 100,
      stop_loss_pct: Number(limits.exits.sl),
      take_profit_pct: Number(limits.exits.tp),
      trailing_stop_pct: Number(limits.exits.trail),
      max_hold_hours: Number(limits.exits.hold),
      stake_usd: Number(limits.size.stake),
      max_open_positions: Number(limits.size.maxOpen),
      daily_cap_usd: Number(limits.size.dailyCap),
      slippage_bps: BUILDER_SLIPPAGE_BPS,
      candle_interval_minutes: minutes,
      mean_lookback_hours: meanHours,
      entry_logic: "or",
    });
    if (!parsed.success)
      return {
        ok: false,
        reason: parsed.error.issues[0]?.message ?? "Those short settings are not valid.",
      };
    return {
      ok: true,
      wire: "paper_scheduler",
      venue,
      row: {
        name,
        kind: "short",
        source: "account",
        raw_text,
        params: {
          rules: [],
          short: parsed.data,
          category: "crypto",
          paper_only: "Account builder paper arm. Live trading is off.",
        },
      },
    };
  }
  const rule = {
    asset: limits.asset,
    direction: "any" as const,
    min_days: 0,
    max_days: 0,
    min_liquidity_usd: 0,
    min_volume24h_usd: 0,
    edge_floor_points: 0,
    max_stake_usd: Number(limits.size.stake),
    max_shares: 1_000_000,
    outcome: "auto" as const,
    max_open_positions: Number(limits.size.maxOpen),
    daily_cap_usd: Number(limits.size.dailyCap),
    slippage_points: 0,
    slippage_bps: BUILDER_SLIPPAGE_BPS,
    notes: DESK_PATH_COPY,
    take_profit_pct: Number(limits.exits.tp),
    stop_loss_pct: Number(limits.exits.sl),
    trailing_stop_pct: Number(limits.exits.trail),
    max_hold_hours: Number(limits.exits.hold),
    venue,
    spot_entry: limits.entry.logic === "breakout" ? ("breakout" as const) : ("dip" as const),
    rsi_buy_below: limits.entry.logic === "rsi" ? Number(limits.entry.rsi) : 0,
    rsi_sell_above: 100,
    candle_interval_minutes: minutes,
    mean_lookback_hours: meanHours,
    spot_edge_floor_points: 1.5,
  };
  const parsed = strategyRuleSchema.safeParse(rule);
  if (!parsed.success)
    return {
      ok: false,
      reason: parsed.error.issues[0]?.message ?? "Those settings are not valid.",
    };
  const rules: StrategyRule[] = [parsed.data];
  const stopped = categoryRulesProblem("crypto_spot", rules);
  if (stopped) return { ok: false, reason: stopped };
  return {
    ok: true,
    wire: "paper_scheduler",
    venue,
    row: {
      name,
      kind: "reentry",
      source: "account",
      raw_text,
      params: {
        rules,
        category: "crypto",
        paper_only: "Account builder paper arm. Live trading is off.",
      },
    },
  };
}

export function savedSetupLabel(config: unknown): string {
  const parsed = holderStrategySchema.safeParse(config);
  if (parsed.success) {
    const venue = venueById(parsed.data.through)?.label ?? parsed.data.through;
    const type: TradingTypeId =
      parsed.data.through === "wallet"
        ? (parsed.data.wallet?.type ?? "crypto_spot")
        : (parsed.data.tradingType ?? "crypto_spot");
    const limits = parsed.data.limits ?? parsed.data.wallet;
    return [venue, tradingTypeLabel(type), limits?.asset, limits?.direction]
      .filter(Boolean)
      .join(" · ");
  }
  const venueId = readStoredVenue(config);
  const type = readStoredType(config);
  if (!venueId || !type) return "Saved setup";
  return [venueById(venueId)?.label ?? venueId, tradingTypeLabel(type)].filter(Boolean).join(" · ");
}
