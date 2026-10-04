import { createFileRoute } from "@tanstack/react-router";

import { SectionTabs } from "@/components/SectionTabs";
import { SigningKeyPanel } from "@/components/SigningKeyPanel";
import { KrakenPanel } from "@/components/KrakenPanel";
import { RobinhoodPanel } from "@/components/RobinhoodPanel";
import { LiveOptIn } from "@/components/LiveOptIn";

export const Route = createFileRoute("/_authenticated/live-trading")({
  head: () => ({
    meta: [
      { title: "Live trading: TEMP Agency" },
      {
        name: "description",
        content:
          "Real money: the Polymarket signing key and the Kraken spot connection your TEMPs trade through.",
      },
      { property: "og:title", content: "Live trading: TEMP Agency" },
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
      <h1 className="text-2xl">Live trading</h1>
      <p className="mt-2 max-w-3xl text-sm">
        This is real money. Your TEMPs trade through the venues connected here: the prediction
        market through the signing key, and Kraken spot through your API key. Disconnect either one
        at any time and nothing more is placed there.
      </p>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <SigningKeyPanel />
        <KrakenPanel />
        <RobinhoodPanel />
      </div>
      <LiveOptIn />
    </main>
  );
}
