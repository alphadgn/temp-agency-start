import { createFileRoute, Link, notFound, useLocation } from "@tanstack/react-router";

import { SectionTabs } from "@/components/SectionTabs";
import { StrategyPairPage } from "@/components/StrategyPairPage";
import { RouteError } from "@/components/RouteStates";
import {
  STRATEGY_CATEGORIES,
  STRATEGY_VENUES,
  strategyCategoryById,
  strategyVenueById,
} from "@/domain/strategy-sources";

/** One page per venue and category in the registry; the Strategy menu links here. */
export const Route = createFileRoute("/_authenticated/strategy/$venue/$category")({
  validateSearch: (search: Record<string, unknown>): { strategy?: string } =>
    typeof search["strategy"] === "string" ? { strategy: search["strategy"] } : {},
  beforeLoad: ({ params }) => {
    if (!strategyVenueById(params.venue) || !strategyCategoryById(params.category)) throw notFound();
  },
  head: ({ params }) => {
    const v = strategyVenueById(params.venue)?.label ?? "Strategy";
    const c = strategyCategoryById(params.category)?.label ?? "";
    const title = `Strategy: ${v}${c ? ` · ${c}` : ""}: TEMP Agency`;
    return {
      meta: [
        { title },
        {
          name: "description",
          content: `${v} ${c} strategies: the rules your TEMPs trade to, with Go live, Go paper and Stop live on each one.`,
        },
        { property: "og:title", content: title },
        { property: "og:description", content: "A saved strategy places nothing until it is armed with Go live or Go paper." },
        { property: "og:type", content: "website" },
        { name: "twitter:card", content: "summary_large_image" },
      ],
    };
  },
  component: StrategyPairRoute,
  errorComponent: RouteError,
  notFoundComponent: StrategyPairNotFound,
});

function StrategyPairRoute() {
  const { venue, category } = Route.useParams();
  const { strategy } = Route.useSearch();
  const { hash } = useLocation();
  const navigate = Route.useNavigate();
  return <StrategyPairPage venueId={venue} categoryId={category} selectedId={strategy ?? ""} anchor={hash}
    onSelect={(id) => void navigate({ search: (prev) => ({ ...prev, strategy: id }), hash: "", resetScroll: false })} />;
}

function StrategyPairNotFound() {
  const { venue, category } = Route.useParams();
  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <SectionTabs section="agency" />
      <h1 className="text-2xl">
        No strategy page at “{venue} / {category}”
      </h1>
      <ul className="mt-3 space-y-2">
        {STRATEGY_VENUES.map((v) => (
          <li key={v.id}>
            {v.label}:{" "}
            {STRATEGY_CATEGORIES.map((c, i) => (
              <span key={c.id}>
                {i > 0 && " · "}
                <Link to="/strategy/$venue/$category" params={{ venue: v.id, category: c.id }} className="underline">
                  {c.label}
                </Link>
              </span>
            ))}
          </li>
        ))}
      </ul>
    </main>
  );
}
