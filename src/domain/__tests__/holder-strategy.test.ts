import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { categoryRulesProblem } from "@/domain/category-rules";
import { liveXpFor } from "@/domain/live-route";
import { strategyRuleSchema } from "@/domain/strategy";
import {
  DESK_PATH_COPY,
  LIVE_OFF_NOTE,
  THINK_TANK_QC_PASSED,
  VENUE_PATHS,
  armBlocker,
  deskPlan,
  holderStrategySchema,
} from "@/domain/holder-strategy";

const wallet = {
  asset: "ETH",
  direction: "long" as const,
  chain: "base" as const,
  type: "margin" as const,
  entry: { logic: "mean" as const, rsi: "", candle: "1h" as const, lookback: "20" },
  size: { stake: "10", dailyCap: "50", maxOpen: "3", leverage: "1" },
  exits: { tp: "7", sl: "3.5", trail: "3.5", hold: "48" },
};
const spot = {
  asset: "BTC" as const,
  direction: "long" as const,
  entry: { logic: "mean" as const, rsi: "", candle: "1h" as const, lookback: "20" },
  size: { stake: "10", dailyCap: "50", maxOpen: "3" },
  exits: { tp: "7", sl: "3.5", trail: "3.5", hold: "48" },
};
const kraken = {
  source: "user" as const,
  strategyId: "",
  through: "kraken" as const,
  limits: spot,
  wallet: null,
};

describe("holder strategy account validation", () => {
  it("accepts margin 1x but refuses 6x", () => {
    const p = { source: "user", strategyId: "", through: "wallet", wallet };
    expect(holderStrategySchema.safeParse(p).success).toBe(true);
    expect(
      holderStrategySchema.safeParse({
        ...p,
        wallet: { ...wallet, size: { ...wallet.size, leverage: "6" } },
      }).success,
    ).toBe(false);
  });
  it("refuses margin on Robinhood Chain", () => {
    expect(
      holderStrategySchema.safeParse({
        source: "user",
        strategyId: "",
        through: "wallet",
        wallet: { ...wallet, chain: "robinhood_chain" },
      }).success,
    ).toBe(false);
  });
  it("checks RSI only for RSI entry", () => {
    expect(
      holderStrategySchema.safeParse({
        source: "user",
        strategyId: "",
        through: "wallet",
        wallet: { ...wallet, entry: { ...wallet.entry, logic: "rsi", rsi: "101" } },
      }).success,
    ).toBe(false);
  });
  it("never awards points for setup or placement", () => {
    expect(liveXpFor(true)).toBe(0);
    expect(liveXpFor(false)).toBe(0);
  });
  it("keeps Kraken and Robinhood labels off MCP and leaves the official paths locked", () => {
    expect(VENUE_PATHS.find((v) => v.id === "kraken")?.label).toBe("Kraken");
    expect(VENUE_PATHS.find((v) => v.id === "robinhood")?.label).toBe("Robinhood");
    expect(VENUE_PATHS.filter((v) => !v.selectable).map((v) => v.id)).toEqual([
      "kraken_mcp",
      "robinhood_mcp",
      "kalshi",
    ]);
    expect(DESK_PATH_COPY).not.toMatch(/handle/i);
    expect(THINK_TANK_QC_PASSED).toBe(false);
    expect(holderStrategySchema.safeParse({ ...kraken, through: "kalshi" }).success).toBe(false);
    expect(holderStrategySchema.safeParse({ ...kraken, source: "think_tank" }).success).toBe(false);
  });
  it("requires strategy limits for Kraken and skips wallet-only fields", () => {
    expect(holderStrategySchema.safeParse(kraken).success).toBe(true);
    expect(holderStrategySchema.safeParse({ ...kraken, limits: null }).success).toBe(false);
    expect(holderStrategySchema.safeParse({ ...kraken, wallet }).success).toBe(false);
    expect(
      holderStrategySchema.safeParse({
        ...kraken,
        limits: { ...spot, entry: { ...spot.entry, candle: "1m" } },
      }).success,
    ).toBe(false);
    expect(
      holderStrategySchema.safeParse({
        ...kraken,
        limits: { ...spot, exits: { ...spot.exits, tp: "0.2" } },
      }).success,
    ).toBe(false);
  });
  it("builds a paper desk rule and refuses a greyed or intern arm", () => {
    const plan = deskPlan(holderStrategySchema.parse(kraken));
    expect(plan.ok && plan.wire).toBe("paper_scheduler");
    if (plan.ok && plan.wire === "paper_scheduler") {
      const rule = (plan.row.params["rules"] as unknown[])[0];
      expect(strategyRuleSchema.safeParse(rule).success).toBe(true);
      expect(categoryRulesProblem("crypto_spot", [rule as never])).toBeNull();
      expect(plan.row.params["paper_only"]).toBeTruthy();
      expect(plan.row.raw_text).not.toMatch(/handle/i);
    }
    const short = deskPlan(
      holderStrategySchema.parse({
        ...kraken,
        limits: { ...spot, direction: "short", entry: { ...spot.entry, logic: "rsi", rsi: "70" } },
      }),
    );
    if (!short.ok || short.wire !== "paper_scheduler") throw new Error("short plan");
    expect(short.row.kind).toBe("short");
    const manual = deskPlan(
      holderStrategySchema.parse({ source: "user", strategyId: "", through: "wallet", wallet }),
    );
    if (!manual.ok) throw new Error(manual.reason);
    expect(manual.wire).toBe("wallet_manual");
    expect(armBlocker({ through: "kraken_mcp", holder: true, analystOrHigher: true })).toMatch(
      /cannot be armed/,
    );
    expect(armBlocker({ through: "kraken", holder: false, analystOrHigher: false })).toMatch(
      /holder/,
    );
    expect(armBlocker({ through: "kraken", holder: true, analystOrHigher: false })).toMatch(
      /Interns/,
    );
    expect(armBlocker({ through: "robinhood", holder: true, analystOrHigher: true })).toBeNull();
  });
  it("the builder does not send Paper to Hire or submit a live route", () => {
    const page = readFileSync(
      new URL("../../components/StrategyStepFlow.tsx", import.meta.url),
      "utf8",
    );
    expect(page).not.toMatch(/\/hire|submitLiveRoute|handles the asset/);
    expect(page).toContain("Go live");
    expect(page).toContain("LIVE_OFF_NOTE");
    expect(LIVE_OFF_NOTE).toBe("Live trading is off.");
    const server = readFileSync(
      new URL("../../lib/holder-strategy.server.ts", import.meta.url),
      "utf8",
    );
    expect(server).toContain('rpc("go_paper"');
    expect(server).not.toMatch(
      /submitLiveRoute|go_live|placeLimitBuy|placeSpotOrder|robinhood-api|kraken-book/,
    );
  });
});
