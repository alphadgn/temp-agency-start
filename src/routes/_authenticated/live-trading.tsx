import { createFileRoute } from "@tanstack/react-router";

import { LiveRoutePanel } from "@/components/LiveRoutePanel";
import { LiveTradingScreen } from "@/components/LiveTradingScreen";

export const Route = createFileRoute("/_authenticated/live-trading")({
  head: () => ({
    meta: [
      { title: "Unified Live Trading Configuration: TEMP Agency" },
      {
        name: "description",
        content:
          "Paper or live trading, Robinhood Agentic, capital, execution, risk, agent permissions, and the 12-check activation. Kraken and Kalshi stay locked.",
      },
      { property: "og:title", content: "Unified Live Trading Configuration: TEMP Agency" },
      {
        property: "og:description",
        content: "One screen for the five live-trading sections and the safety gate. No order is placed from this page.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: LiveTradingRoute,
});

function LiveTradingRoute() {
  return (
    <>
      <LiveTradingScreen />
      <div className="mx-auto max-w-3xl px-4 pb-8 sm:max-w-5xl">
        <LiveRoutePanel />
      </div>
    </>
  );
}
