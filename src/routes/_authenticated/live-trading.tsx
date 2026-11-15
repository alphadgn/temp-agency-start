import { createFileRoute } from "@tanstack/react-router";

import { SectionTabs } from "@/components/SectionTabs";
import { SigningKeyPanel } from "@/components/SigningKeyPanel";
import { KrakenPanel } from "@/components/KrakenPanel";
import { RobinhoodPanel } from "@/components/RobinhoodPanel";
import { LiveOptIn } from "@/components/LiveOptIn";
import { KalshiPanel } from "@/components/KalshiPanel";
import { LiveRoutePanel } from "@/components/LiveRoutePanel";

export const Route = createFileRoute("/_authenticated/live-trading")({
  head: () => ({
    meta: [
      { title: "Live Trading Settings: TEMP Agency" },
      {
        name: "description",
        content:
          "Manage Kraken, Robinhood Crypto API keys, Robinhood Agentic OAuth, prediction-market and Kalshi connections with explicit real-funds safeguards.",
      },
      { property: "og:title", content: "Live Trading Settings: TEMP Agency" },
      { property: "og:description", content: "Manage the venue connections and explicit real-funds trading settings used by your TEMPs." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: LiveTradingPage,
});

function LiveTradingPage() {
  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <SectionTabs section="agency" />
      <h1 className="text-2xl">Live Trading Settings</h1>
      <p className="mt-2 max-w-3xl text-sm">
        This is real money. Your TEMPs trade through the venues connected here: the prediction
        market through the signing key, Kraken spot through your API key, and Robinhood crypto through its Crypto API key. Robinhood equities use a separate Agentic (MCP) OAuth connection and dedicated account. Disconnect any one
        at any time and nothing more is placed there.
      </p>
      <LiveRoutePanel />
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <SigningKeyPanel />
        <KrakenPanel />
        <div id="robinhood" className="scroll-mt-24">
          <RobinhoodPanel />
        </div>
        <div className="scroll-mt-24">
          <KalshiPanel />
        </div>
      </div>
      <LiveOptIn />
    </main>
  );
}
