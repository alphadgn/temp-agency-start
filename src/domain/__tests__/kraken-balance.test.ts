import { describe, expect, it } from "vitest";
import { mergeBalances, parseBalanceAnswer, tidyAsset, isUsdCash } from "@/domain/kraken-balance";

describe("Kraken balance normalisation", () => {
  it("merges USD.F, ZUSD and ZUSD.HOLD into one USD line", () => {
    const merged = mergeBalances(
      parseBalanceAnswer({
        ZUSD: { balance: "10.00", hold_trade: "2.00" },
        "USD.F": { balance: "5.50", hold_trade: "0" },
        "ZUSD.HOLD": "1.25",
      }),
    );
    const usd = merged.find((m) => m.asset === "USD")!;
    expect(usd.balance).toBeCloseTo(16.75);
    expect(usd.free).toBeCloseTo(14.75);
  });
  it("counts a USDC-only account as cash", () => {
    const merged = mergeBalances(parseBalanceAnswer({ USDC: "42.10" }));
    expect(merged).toHaveLength(1);
    expect(merged[0]!.asset).toBe("USDC");
    expect(isUsdCash(merged[0]!.asset)).toBe(true);
    expect(merged[0]!.free).toBeCloseTo(42.1);
  });
  it("strips legacy prefixes and earn suffixes", () => {
    expect(tidyAsset("XXBT")).toBe("XBT");
    expect(tidyAsset("XBT.M")).toBe("XBT");
    expect(tidyAsset("ETH.S")).toBe("ETH");
    expect(tidyAsset("ZEUR")).toBe("EUR");
    expect(tidyAsset("USDT")).toBe("USDT");
  });
});
