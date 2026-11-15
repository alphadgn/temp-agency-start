// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-start", async (orig) => {
  const actual = await orig<typeof import("@tanstack/react-start")>();
  return { ...actual, useServerFn: () => async () => [] };
});

import { StrategyStepFlow, TradingTypeOptions } from "@/components/StrategyStepFlow";
import { tradingTypeChoices } from "@/domain/trading-types";

describe("strategy builder first screen", () => {
  it("opens on the account objective and does not offer Go live yet", () => {
    const html = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <StrategyStepFlow assets={["BTC", "ETH", "SOL"]} filePicker={null} />
      </QueryClientProvider>,
    );
    expect(html).toContain("1. Objective");
    expect(html).toContain("Think Tank");
    expect(html).toContain("User Strategy");
    expect(html).toContain("Saved setup");
    expect(html).not.toContain("Go live");
    expect(html).not.toContain(">Hire<");
  });

  it("does not select a greyed trading type", async () => {
    const onSelect = vi.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        <TradingTypeOptions
          label="Kraken trading type"
          venue="kraken"
          pathSelectable
          selectedId=""
          onSelect={onSelect}
          choices={tradingTypeChoices({
            venue: "kraken",
            keys: { kraken: true, robinhood: false, kalshi: false },
            level: { held: 1, analystOrHigher: true, liveUnlocked: false },
          })}
        />,
      );
    });
    const buttons = [...host.querySelectorAll("button")];
    const grey = buttons.find((button) => button.textContent === "Prediction markets");
    const spot = buttons.find((button) => button.textContent === "Crypto Spot");
    expect(grey).toBeTruthy();
    expect(grey?.disabled).toBe(true);
    expect(grey?.getAttribute("aria-disabled")).toBe("true");
    expect(grey?.textContent).toBe("Prediction markets");
    grey?.click();
    expect(onSelect).not.toHaveBeenCalled();
    expect(spot?.disabled).toBe(false);
    expect(spot?.className).toContain("venue-selected-kraken");
    spot?.click();
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith("crypto_spot");
    root.unmount();
    host.remove();
  });
});
