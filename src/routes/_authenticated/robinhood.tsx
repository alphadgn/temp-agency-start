import { createFileRoute } from "@tanstack/react-router";

import { SectionTabs } from "@/components/SectionTabs";

export const Route = createFileRoute("/_authenticated/robinhood")({
  head: () => ({
    meta: [
      { title: "Robinhood: TEMP Agency" },
      {
        name: "description",
        content: "Connecting Robinhood so your TEMPs can trade there is coming soon.",
      },
      { property: "og:title", content: "Robinhood: TEMP Agency" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: RobinhoodPage,
});

function RobinhoodPage() {
  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <SectionTabs section="agency" />
      <h1 className="text-2xl">Robinhood</h1>
      <section className="mt-4 max-w-3xl border-2 border-line bg-paper p-4 hard-sm sm:p-6">
        <div className="stencil inline-block border-2 border-line bg-lime px-2 py-1">
          Coming soon
        </div>
        <p className="mt-3 text-sm">
          Connect your Robinhood account through Robinhood&apos;s CLI so your TEMPs can trade there,
          the same way they trade on Kraken: inside your strategy&apos;s limits, with Manual or
          Automatic approval.
        </p>
        <p className="mt-2 text-sm text-ink-muted">
          Nothing is connected yet, and nothing on this tab can place an order. Until it is ready,
          use Live trading for Kraken and the prediction market.
        </p>
      </section>
    </main>
  );
}
