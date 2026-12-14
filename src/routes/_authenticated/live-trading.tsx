import { createFileRoute } from "@tanstack/react-router";

import { LiveTradingScreen } from "@/components/LiveTradingScreen";

export const Route = createFileRoute("/_authenticated/live-trading")({
  head: () => ({
    meta: [
      { title: "Trading Configuration: TEMP Agency" },
      {
        name: "description",
        content:
          "Paper or live trading, Robinhood Agentic or Kraken, capital, execution, risk, agent permissions, and the 12-check activation.",
      },
      { property: "og:title", content: "Trading Configuration: TEMP Agency" },
      {
        property: "og:description",
        content: "One dropdown at a time: paper or live, asset class, provider, execution, risk and agent authorization. No order is placed from this page.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: LiveTradingRoute,
});

function LiveTradingRoute() {
  return <LiveTradingScreen />;
}
