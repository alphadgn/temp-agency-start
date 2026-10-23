import { createFileRoute, Link, notFound } from "@tanstack/react-router";

import { SectionTabs } from "@/components/SectionTabs";
import { StrategySourcePage } from "@/components/StrategySourcePage";
import { GroupStrategyPage } from "@/components/GroupStrategyPage";
import { RouteError } from "@/components/RouteStates";
import { STRATEGY_SOURCES, strategySourceById } from "@/domain/strategy-sources";

/** One page per strategy source in the registry; the menu links here. */
export const Route = createFileRoute("/_authenticated/strategy/$source")({
  beforeLoad: ({ params }) => {
    const source = strategySourceById(params.source);
    if (!source) throw notFound();
    return { strategySource: source };
  },
  head: ({ params }) => {
    const label = strategySourceById(params.source)?.label ?? "Strategy";
    return {
      meta: [
        { title: `Strategy: ${label}: TEMP Agency` },
        {
          name: "description",
          content: `${label} strategies: the rules your TEMPs trade to, with Go live, Go paper and Stop live on each one.`,
        },
        { property: "og:title", content: `Strategy: ${label}: TEMP Agency` },
        {
          property: "og:description",
          content: "A saved strategy places nothing until it is armed with Go live or Go paper.",
        },
        { property: "og:type", content: "website" },
        { name: "twitter:card", content: "summary_large_image" },
      ],
    };
  },
  component: StrategySourceRoute,
  errorComponent: RouteError,
  notFoundComponent: StrategySourceNotFound,
});

function StrategySourceRoute() {
  const { strategySource } = Route.useRouteContext();
  if (strategySource.template === "perps" || strategySource.template === "prediction") return <GroupStrategyPage source={strategySource} />;
  return <StrategySourcePage source={strategySource} />;
}

function StrategySourceNotFound() {
  const { source } = Route.useParams();
  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <SectionTabs section="agency" />
      <h1 className="text-2xl">No strategy source called “{source}”</h1>
      <ul className="mt-3 space-y-2">
        {STRATEGY_SOURCES.map((s) => (
          <li key={s.id}>
            <Link to="/strategy/$source" params={{ source: s.id }} className="underline">
              {s.label}
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
