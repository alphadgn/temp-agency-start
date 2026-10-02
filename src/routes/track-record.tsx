import { createFileRoute } from "@tanstack/react-router";
import { HouseReplay } from "@/components/HouseReplay";

export const Route = createFileRoute("/track-record")({
  head: () => ({
    meta: [
      { title: "Track record: TEMP Agency" },
      {
        name: "description",
        content:
          "The house strategies replayed over Kraken's own candle history: trades taken, hit rate, fees paid and the worst drawdown, with the limits of the replay stated.",
      },
      { property: "og:title", content: "Track record: TEMP Agency" },
      {
        property: "og:description",
        content:
          "Every price printed on Kraken. A replay of the rules on past prices, not a claim about money that changed hands.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: TrackRecordPage,
});

function TrackRecordPage() {
  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <h1 className="text-2xl">Track record</h1>
      <div className="mt-4">
        <HouseReplay />
      </div>
    </main>
  );
}
