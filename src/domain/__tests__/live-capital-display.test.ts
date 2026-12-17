import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { formatLoadedUsd, liveCapitalFigures, UNLOADED_BALANCE, type LiveCapitalBalances } from "@/domain/live-capital-display";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const unread: LiveCapitalBalances = {
  krakenTotalUsd: null,
  krakenFreeCashUsd: null,
  robinhoodTotalUsd: null,
  robinhoodFreeCashUsd: null,
};

describe("unread balances", () => {
  it("shows Not loaded for an unknown amount and $0.00 only for a reported zero", () => {
    expect(formatLoadedUsd(null)).toBe(UNLOADED_BALANCE);
    expect(formatLoadedUsd(Number.NaN)).toBe(UNLOADED_BALANCE);
    expect(formatLoadedUsd(Number.POSITIVE_INFINITY)).toBe(UNLOADED_BALANCE);
    expect(formatLoadedUsd(null)).not.toBe("$0.00");
    expect(formatLoadedUsd(0)).toBe("$0.00");
    expect(formatLoadedUsd(1250.5)).toBe("$1,250.50");
  });

  it("shows Not loaded, never $0.00, when Robinhood is selected and the balance was not read", () => {
    const figures = liveCapitalFigures("robinhood_mcp", unread);
    expect(figures.accountBalance).toBe("Not loaded");
    expect(figures.buyingPower).toBe("Not loaded");
    expect(figures.accountBalance).not.toBe("$0.00");
    expect(figures.buyingPower).not.toBe("$0.00");
    expect(JSON.stringify(figures)).not.toContain("$0.00");
  });

  it("uses the Robinhood balance read when it exists, including a reported zero", () => {
    const figures = liveCapitalFigures("robinhood_mcp", {
      ...unread,
      robinhoodTotalUsd: 840.25,
      robinhoodFreeCashUsd: 0,
    });
    expect(figures.accountBalance).toBe("$840.25");
    expect(figures.buyingPower).toBe("$0.00");
  });

  it("shows Not loaded for an unread Kraken total and keeps a reported free-cash zero", () => {
    const figures = liveCapitalFigures("kraken", {
      ...unread,
      krakenFreeCashUsd: 0,
    });
    expect(figures.accountBalance).toBe("Not loaded");
    expect(figures.accountBalance).not.toBe("$0.00");
    expect(figures.buyingPower).toBe("$0.00");
    expect(figures.krakenFreeCash).toBe("$0.00");
  });

  it("the live trading screen and help copy never present an unread balance as $0.00", () => {
    const screen = read("../../components/LiveTradingScreen.tsx");
    const help = read("../../content/help-desk-guide.md");
    expect(screen).toContain("liveCapitalFigures");
    expect(screen).not.toContain("(value ?? 0)");
    expect(screen).not.toContain("shows $0.00");
    expect(screen).toContain("shows Not loaded, never $0.00");
    expect(help).toContain("A balance that could not be read shows Not loaded on this screen, never $0.00.");
    expect(help).not.toContain("shows $0.00 on this screen");
    expect(help).not.toContain("`/strategy` opens the armed strategy's page");
    expect(help).toContain("only a `?tab=` link redirects");
  });
});
