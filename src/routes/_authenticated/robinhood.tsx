import { createFileRoute } from "@tanstack/react-router";

import { SectionTabs } from "@/components/SectionTabs";
import { RobinhoodPanel } from "@/components/RobinhoodPanel";

export const Route = createFileRoute("/_authenticated/robinhood")({
  head: () => ({
    meta: [
      { title: "Robinhood: TEMP Agency" },
      {
        name: "description",
        content: "Robinhood connection status for your TEMPs.",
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
      <div className="mt-4 max-w-xl">
        <RobinhoodPanel />
      </div>
    </main>
  );
}
