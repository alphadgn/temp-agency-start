import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-start", async (orig) => {
  const actual = await orig<typeof import("@tanstack/react-start")>();
  return { ...actual, useServerFn: () => async () => [] };
});

import { StrategyStepFlow } from "@/components/StrategyStepFlow";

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
});
