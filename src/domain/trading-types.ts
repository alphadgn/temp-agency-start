import { z } from "zod";
import type { WalletTradingType } from "@/domain/live-route";

/**
 * Trading types shown on every venue path in the account builder.
 * The list is always the same seven labels, in this order. A type is greyed
 * when any current rule disqualifies it. Account-level checks (options
 * approval, margin enablement, and the like) plug in through `accountBlocked`.
 * That hook is synchronous on purpose: this build does not call an exchange.
 *
 * Paper and live share this list. A Floor Trader unlock does not open or
 * close a type on its own; that gate stays on go-live. Interns and
 * non-holders cannot trade, so every type stays grey for them.
 */

export const TRADING_TYPE_IDS = [
  "crypto_spot",
  "crypto_margin",
  "stocks",
  "options",
  "futures",
  "perpetuals",
  "prediction",
] as const;

export type TradingTypeId = (typeof TRADING_TYPE_IDS)[number];

export const TRADING_TYPE_LABEL: Record<TradingTypeId, string> = {
  crypto_spot: "Crypto Spot",
  crypto_margin: "Crypto Margin",
  stocks: "Stocks",
  options: "Options",
  futures: "Futures",
  perpetuals: "Perpetuals",
  prediction: "Prediction markets",
};

export const TRADING_VENUE_IDS = [
  "kraken",
  "robinhood",
  "wallet",
  "kraken_mcp",
  "robinhood_mcp",
  "kalshi",
] as const;

export type TradingVenueId = (typeof TRADING_VENUE_IDS)[number];

/**
 * Official API types a path may offer.
 * Kraken direct keys: Crypto Spot only.
 * Robinhood direct Crypto API: Crypto Spot only. Stocks and Options stay
 * closed until a later build.
 * Kalshi, Official Kraken MCP and Official Robinhood MCP: none. MCP paths
 * are not a silent stand-in for the direct connection.
 * User Wallet: all seven, still subject to the holder level.
 */
const OFFICIAL: Record<TradingVenueId, readonly TradingTypeId[]> = {
  kraken: ["crypto_spot"],
  robinhood: ["crypto_spot"],
  wallet: TRADING_TYPE_IDS,
  kalshi: [],
  kraken_mcp: [],
  robinhood_mcp: [],
};

const LEGACY_TYPE: Record<string, TradingTypeId> = {
  spot: "crypto_spot",
  margin: "crypto_margin",
};

export const UNAVAILABLE_SETUP_PROMPT =
  "This setup is switched off. Pick an available trading type. Nothing will trade on it.";

export interface VenueKeyConnections {
  readonly kraken: boolean;
  readonly robinhood: boolean;
  readonly kalshi: boolean;
}

/** False means the key read failed. Do not switch a setup off on a failed read. */
export interface VenueKeyKnown {
  readonly kraken: boolean;
  readonly robinhood: boolean;
  readonly kalshi: boolean;
}

export interface HolderTradeLevel {
  readonly held: number | null;
  /** A currently held agent is Analyst or higher. Interns never trade. */
  readonly analystOrHigher: boolean;
  /**
   * Floor Trader unlock or an Analyst-or-higher owner override.
   * Recorded so a later account check can see it. It does not change
   * which types are grey: paper uses the same list as live.
   */
  readonly liveUnlocked: boolean;
}

/**
 * Later account-level checks. Return true to grey that type.
 * Must not call an exchange. The default blocks nothing.
 */
export type AccountTradingBlock = (type: TradingTypeId, venue: TradingVenueId) => boolean;

export const noAccountBlock: AccountTradingBlock = () => false;

export interface TradingFacts {
  readonly keys: VenueKeyConnections;
  readonly level: HolderTradeLevel;
  readonly accountBlocked?: AccountTradingBlock;
}

export interface SavedSetupFacts extends TradingFacts {
  readonly keysKnown: VenueKeyKnown;
  readonly levelKnown: boolean;
}

export interface TradingTypeChoice {
  readonly id: TradingTypeId;
  readonly label: string;
  readonly disabled: boolean;
}

export function tradingTypeLabel(id: TradingTypeId): string {
  return TRADING_TYPE_LABEL[id];
}

/** Old saved values: spot is Crypto Spot, margin is Crypto Margin. */
export function parseTradingType(value: unknown): TradingTypeId | null {
  if (typeof value !== "string") return null;
  const mapped = LEGACY_TYPE[value] ?? value;
  return (TRADING_TYPE_IDS as readonly string[]).includes(mapped)
    ? (mapped as TradingTypeId)
    : null;
}

export const tradingTypeSchema = z.union([
  z.literal("spot").transform(() => "crypto_spot" as const),
  z.literal("margin").transform(() => "crypto_margin" as const),
  z.enum([
    "crypto_spot",
    "crypto_margin",
    "stocks",
    "options",
    "futures",
    "perpetuals",
    "prediction",
  ]),
]);

/** Maps a builder type onto the existing live-route enum. New types have no route. */
export function toLiveRouteType(type: TradingTypeId): WalletTradingType | null {
  switch (type) {
    case "crypto_spot":
      return "spot";
    case "crypto_margin":
      return "margin";
    case "options":
    case "futures":
    case "perpetuals":
      return type;
    default:
      return null;
  }
}

export function isTradingVenueId(id: string): id is TradingVenueId {
  return (TRADING_VENUE_IDS as readonly string[]).includes(id);
}

export function holderMayTrade(level: HolderTradeLevel): boolean {
  return level.held !== null && level.held >= 1 && level.analystOrHigher;
}

function keysOpen(venue: TradingVenueId, keys: VenueKeyConnections): boolean {
  if (venue === "wallet") return true;
  if (venue === "kraken") return keys.kraken;
  if (venue === "robinhood") return keys.robinhood;
  if (venue === "kalshi") return keys.kalshi;
  return false;
}

/** Every path returns the same seven types. `disabled` is the grey state. */
export function tradingTypeChoices(input: {
  venue: TradingVenueId;
  keys: VenueKeyConnections;
  level: HolderTradeLevel;
  accountBlocked?: AccountTradingBlock;
}): TradingTypeChoice[] {
  const block = input.accountBlocked ?? noAccountBlock;
  const allowed = holderMayTrade(input.level);
  const connected = keysOpen(input.venue, input.keys);
  return TRADING_TYPE_IDS.map((id) => ({
    id,
    label: TRADING_TYPE_LABEL[id],
    disabled:
      !OFFICIAL[input.venue].includes(id) || !connected || !allowed || block(id, input.venue),
  }));
}

/** A greyed or locked choice cannot be selected. */
export function selectTradingType(
  choice: { id: TradingTypeId; disabled: boolean },
  pathSelectable: boolean,
): TradingTypeId | null {
  if (!pathSelectable || choice.disabled) return null;
  return choice.id;
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function readStoredVenue(config: unknown): TradingVenueId | null {
  const row = recordOf(config);
  const through = row?.["through"];
  return typeof through === "string" && isTradingVenueId(through) ? through : null;
}

/** Legacy Kraken and Robinhood rows were Crypto Spot. Wallet reads its type field. */
export function readStoredType(config: unknown): TradingTypeId | null {
  const row = recordOf(config);
  if (!row) return null;
  const direct = parseTradingType(row["tradingType"]) ?? parseTradingType(row["type"]);
  if (direct) return direct;
  const wallet = recordOf(row["wallet"]);
  const walletType = wallet ? parseTradingType(wallet["type"]) : null;
  if (walletType) return walletType;
  if (row["through"] === "kraken" || row["through"] === "robinhood") return "crypto_spot";
  return null;
}

export function configIsOn(config: unknown): boolean {
  const row = recordOf(config);
  return row?.["armed"] === true || row?.["active"] === true;
}

export function switchedOffConfig(config: unknown): Record<string, unknown> {
  return { ...(recordOf(config) ?? {}), armed: false, active: false };
}

/**
 * Keep the record. Switch it off when the saved type cannot be used.
 * A failed key or holdings read does not switch off a type the venue can offer.
 */
export function savedSetupStanding(
  config: unknown,
  facts: SavedSetupFacts,
): { switchOff: boolean } {
  const venue = readStoredVenue(config);
  const type = readStoredType(config);
  if (!venue || !type) return { switchOff: false };
  if (!OFFICIAL[venue].includes(type)) return { switchOff: true };
  const keyed = venue === "kraken" || venue === "robinhood" || venue === "kalshi";
  if (keyed && facts.keysKnown[venue] && !facts.keys[venue]) return { switchOff: true };
  if (facts.levelKnown && !holderMayTrade(facts.level)) return { switchOff: true };
  if (!facts.levelKnown) return { switchOff: false };
  if (keyed && !facts.keysKnown[venue]) return { switchOff: false };
  const choice = tradingTypeChoices({
    venue,
    keys: facts.keys,
    level: facts.level,
    ...(facts.accountBlocked ? { accountBlocked: facts.accountBlocked } : {}),
  }).find((item) => item.id === type);
  return { switchOff: choice?.disabled === true };
}

export interface SwitchOffPlan {
  readonly needsType: boolean;
  readonly config: unknown;
  readonly write: boolean;
  readonly disarmAccountStrategies: boolean;
}

export function planSavedSetupSwitchOff(config: unknown, facts: SavedSetupFacts): SwitchOffPlan {
  if (!savedSetupStanding(config, facts).switchOff) {
    return { needsType: false, config, write: false, disarmAccountStrategies: false };
  }
  const on = configIsOn(config);
  return {
    needsType: true,
    config: on ? switchedOffConfig(config) : config,
    write: on,
    disarmAccountStrategies: on,
  };
}

/** Closed until a fresh read says otherwise. Unknown holdings grey every type. */
export function tradingFactsFrom(data: unknown): TradingFacts {
  const closed: TradingFacts = {
    keys: { kraken: false, robinhood: false, kalshi: false },
    level: { held: null, analystOrHigher: false, liveUnlocked: false },
  };
  const row = recordOf(data);
  const keys = recordOf(row?.["keys"]);
  const level = recordOf(row?.["level"]);
  if (!keys || !level) return closed;
  const held = level["held"];
  return {
    keys: {
      kraken: keys["kraken"] === true,
      robinhood: keys["robinhood"] === true,
      kalshi: keys["kalshi"] === true,
    },
    level: {
      held: typeof held === "number" && Number.isFinite(held) ? held : null,
      analystOrHigher: level["analystOrHigher"] === true,
      liveUnlocked: level["liveUnlocked"] === true,
    },
  };
}
