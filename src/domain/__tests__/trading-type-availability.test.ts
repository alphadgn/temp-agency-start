import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { holderStrategySchema, underlyingVenue, VENUE_PATHS } from "@/domain/holder-strategy";
import {
  planSavedSetupSwitchOff,
  selectTradingType,
  tradingTypeChoices,
  tradingTypeSchema,
  TRADING_TYPE_IDS,
  TRADING_TYPE_LABEL,
  type HolderTradeLevel,
  type SavedSetupFacts,
  type TradingTypeId,
  type TradingVenueId,
  type VenueKeyConnections,
} from "@/domain/trading-types";

const LABELS = TRADING_TYPE_IDS.map((id) => TRADING_TYPE_LABEL[id]);
const analyst: HolderTradeLevel = { held: 1, analystOrHigher: true, liveUnlocked: false };
const floor: HolderTradeLevel = { held: 1, analystOrHigher: true, liveUnlocked: true };
const intern: HolderTradeLevel = { held: 2, analystOrHigher: false, liveUnlocked: true };
const outsider: HolderTradeLevel = { held: 0, analystOrHigher: true, liveUnlocked: true };
const unknown: HolderTradeLevel = { held: null, analystOrHigher: true, liveUnlocked: true };
const on: VenueKeyConnections = { kraken: true, robinhood: true, kalshi: true };
const off: VenueKeyConnections = { kraken: false, robinhood: false, kalshi: false };

function openIds(venue: TradingVenueId, keys: VenueKeyConnections, level: HolderTradeLevel) {
  const choices = tradingTypeChoices({ venue, keys, level });
  expect(choices.map((choice) => choice.label)).toEqual(LABELS);
  return choices.filter((choice) => !choice.disabled).map((choice) => choice.id);
}

const known: SavedSetupFacts["keysKnown"] = { kraken: true, robinhood: true, kalshi: true };

function facts(patch: Partial<SavedSetupFacts> = {}): SavedSetupFacts {
  return {
    keys: on,
    keysKnown: known,
    level: analyst,
    levelKnown: true,
    ...patch,
  };
}

describe("trading type availability", () => {
  it("lists the seven types in order", () => {
    expect(LABELS).toEqual([
      "Crypto Spot",
      "Crypto Margin",
      "Stocks",
      "Options",
      "Futures",
      "Perpetuals",
      "Prediction markets",
    ]);
  });

  it("greys by venue, connection and holder level, with the same list for paper and live", () => {
    const venues: TradingVenueId[] = [
      "kraken",
      "robinhood",
      "wallet",
      "kalshi",
      "kraken_mcp",
      "robinhood_mcp",
    ];
    for (const venue of venues) {
      for (const keys of [on, off]) {
        expect(openIds(venue, keys, intern)).toEqual([]);
        expect(openIds(venue, keys, outsider)).toEqual([]);
        expect(openIds(venue, keys, unknown)).toEqual([]);
        expect(openIds(venue, keys, analyst)).toEqual(openIds(venue, keys, floor));
      }
    }
    expect(openIds("kraken", on, analyst)).toEqual(["crypto_spot"]);
    expect(openIds("kraken", off, analyst)).toEqual([]);
    expect(openIds("robinhood", on, floor)).toEqual(["crypto_spot"]);
    expect(openIds("robinhood", off, floor)).toEqual([]);
    expect(openIds("wallet", off, analyst)).toEqual([...TRADING_TYPE_IDS]);
    expect(openIds("kalshi", on, floor)).toEqual([]);
    expect(openIds("kraken_mcp", on, floor)).toEqual([]);
    expect(openIds("robinhood_mcp", on, floor)).toEqual([]);
    const robinhood = tradingTypeChoices({ venue: "robinhood", keys: on, level: floor });
    for (const id of [
      "stocks",
      "options",
      "crypto_margin",
      "futures",
      "perpetuals",
      "prediction",
    ] as const)
      expect(robinhood.find((choice) => choice.id === id)?.disabled).toBe(true);
  });

  it("leaves an account-level hook and does not call an exchange", () => {
    const choices = tradingTypeChoices({
      venue: "wallet",
      keys: off,
      level: analyst,
      accountBlocked: (type) => type === "options",
    });
    expect(choices.find((choice) => choice.id === "options")?.disabled).toBe(true);
    expect(choices.find((choice) => choice.id === "stocks")?.disabled).toBe(false);
    const domain = readFileSync(new URL("../trading-types.ts", import.meta.url), "utf8");
    const reader = readFileSync(
      new URL("../../lib/trading-type-facts.server.ts", import.meta.url),
      "utf8",
    );
    expect(domain + reader).not.toMatch(
      /kraken-api|robinhood-api|kalshi-api|kraken\.server|placeSpotOrder|placeLimitBuy/,
    );
  });

  it("does not select MCP paths or fall back to the direct desks", () => {
    expect(VENUE_PATHS.filter((path) => !path.selectable).map((path) => path.id)).toEqual([
      "kraken_mcp",
      "robinhood_mcp",
      "kalshi",
    ]);
    expect(underlyingVenue("kraken_mcp")).toBeNull();
    expect(underlyingVenue("robinhood_mcp")).toBeNull();
    expect(underlyingVenue("kraken")).toBe("kraken");
    const source = readFileSync(new URL("../holder-strategy.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/kraken_mcp"\) return "kraken"/);
    expect(source).not.toMatch(/robinhood_mcp"\) return "robinhood"/);
    const page = readFileSync(
      new URL("../../components/StrategyStepFlow.tsx", import.meta.url),
      "utf8",
    );
    expect(page).not.toContain("underlyingVenue");
    const spot = tradingTypeChoices({ venue: "kraken", keys: on, level: analyst })[0]!;
    expect(selectTradingType({ ...spot, disabled: true }, true)).toBeNull();
    expect(selectTradingType(spot, false)).toBeNull();
    expect(selectTradingType(spot, true)).toBe("crypto_spot");
  });

  it("reads old wallet types as Crypto Spot and Crypto Margin", () => {
    expect(tradingTypeSchema.parse("spot")).toBe("crypto_spot");
    expect(tradingTypeSchema.parse("margin")).toBe("crypto_margin");
    expect(tradingTypeSchema.parse("prediction")).toBe("prediction");
    const wallet = {
      asset: "ETH",
      direction: "long" as const,
      chain: "base" as const,
      type: "spot" as const,
      entry: { logic: "mean" as const, rsi: "", candle: "1h" as const, lookback: "20" },
      size: { stake: "10", dailyCap: "50", maxOpen: "3", leverage: "1" },
      exits: { tp: "7", sl: "3.5", trail: "3.5", hold: "48" },
    };
    const parsed = holderStrategySchema.parse({
      source: "user",
      strategyId: "",
      through: "wallet",
      wallet,
    });
    expect(parsed.wallet?.type).toBe("crypto_spot");
    expect(
      holderStrategySchema.safeParse({
        source: "user",
        strategyId: "",
        through: "wallet",
        wallet: { ...wallet, type: "stocks", size: { ...wallet.size, leverage: "6" } },
      }).success,
    ).toBe(false);
    expect(
      holderStrategySchema.safeParse({
        source: "user",
        strategyId: "",
        through: "wallet",
        wallet: { ...wallet, type: "prediction" },
      }).success,
    ).toBe(true);
  });

  it("switches an unavailable saved setup off and keeps the record", () => {
    const saved = {
      source: "user",
      through: "kraken",
      tradingType: "prediction",
      armed: true,
      active: true,
      limits: { asset: "BTC" },
    };
    const plan = planSavedSetupSwitchOff(saved, facts());
    expect(plan.needsType).toBe(true);
    expect(plan.write).toBe(true);
    expect(plan.disarmAccountStrategies).toBe(true);
    expect(plan.config).toMatchObject({
      armed: false,
      active: false,
      tradingType: "prediction",
      limits: { asset: "BTC" },
    });
    expect(planSavedSetupSwitchOff({ ...saved, armed: false, active: false }, facts()).write).toBe(
      false,
    );
    const spot = { through: "kraken", tradingType: "crypto_spot", armed: true };
    expect(planSavedSetupSwitchOff(spot, facts()).needsType).toBe(false);
    expect(planSavedSetupSwitchOff(spot, facts({ keys: off, keysKnown: known })).needsType).toBe(
      true,
    );
    expect(
      planSavedSetupSwitchOff(
        spot,
        facts({ keysKnown: { kraken: false, robinhood: true, kalshi: true } }),
      ).needsType,
    ).toBe(false);
    expect(
      planSavedSetupSwitchOff(
        { through: "wallet", type: "spot", armed: true },
        facts({ level: intern }),
      ).needsType,
    ).toBe(true);
    expect(
      planSavedSetupSwitchOff(
        { through: "kraken_mcp", tradingType: "crypto_spot", armed: true },
        facts(),
      ).needsType,
    ).toBe(true);
  });
});
