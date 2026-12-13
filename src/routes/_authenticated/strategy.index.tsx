import { createFileRoute, redirect } from "@tanstack/react-router";

import { StrategyChooserPage } from "@/components/StrategyChooserPage";
import { RouteError } from "@/components/RouteStates";
import { legacyStrategyPage } from "@/domain/strategy-sources";

/**
 * /strategy shows the asset class bar and nothing else until a class is
 * picked (`?asset=`); the pick then reveals that class's venues. An old
 * ?tab= link still goes straight to its venue/category page.
 */
export const Route = createFileRoute("/_authenticated/strategy/")({
  validateSearch: (search: Record<string, unknown>): { tab?: string; asset?: string } => ({
    ...(typeof search["tab"] === "string" ? { tab: search["tab"] } : {}),
    ...(typeof search["asset"] === "string" ? { asset: search["asset"] } : {}),
  }),
  beforeLoad: ({ search, location }) => {
    if (typeof search.tab !== "string") return;
    const page = legacyStrategyPage(search.tab);
    if (!page) return;
    const hash = page.hash ?? (location.hash || undefined);
    throw redirect({
      to: "/strategy/$venue/$category",
      params: { venue: page.venue, category: page.category },
      ...(hash ? { hash } : {}),
      replace: true,
    });
  },
  head: () => ({
    meta: [
      { title: "Strategy: TEMP Agency" },
      { name: "description", content: "Pick an asset class to see the venues and strategies your TEMPs can trade it with." },
      { property: "og:title", content: "Strategy: TEMP Agency" },
      { property: "og:description", content: "Pick an asset class, then a venue, then a strategy. Nothing trades until a strategy is armed." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: StrategyIndexRoute,
  errorComponent: RouteError,
});

function StrategyIndexRoute() {
  const { asset } = Route.useSearch();
  return <StrategyChooserPage asset={asset ?? ""} />;
}
