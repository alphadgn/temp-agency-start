import { createFileRoute, Link, notFound, redirect } from "@tanstack/react-router";

import { SectionTabs } from "@/components/SectionTabs";
import { legacyStrategyPage, STRATEGY_VENUES } from "@/domain/strategy-sources";

/**
 * Old one-segment strategy links: /strategy/kraken, /strategy/user-data,
 * /strategy/short (to Kraken · Crypto #short), /strategy/metals (to Kalshi ·
 * Metals) and so on. Each goes to its venue/category page; a venue name
 * alone opens its first category.
 */
export const Route = createFileRoute("/_authenticated/strategy/$venue/")({
  beforeLoad: ({ params, location }) => {
    const page = legacyStrategyPage(params.venue);
    if (!page) throw notFound();
    const hash = page.hash ?? (location.hash || undefined);
    throw redirect({
      to: "/strategy/$venue/$category",
      params: { venue: page.venue, category: page.category },
      ...(hash ? { hash } : {}),
      replace: true,
    });
  },
  notFoundComponent: LegacyNotFound,
});

function LegacyNotFound() {
  const { venue } = Route.useParams();
  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <SectionTabs section="agency" />
      <h1 className="text-2xl">No strategy page called “{venue}”</h1>
      <ul className="mt-3 space-y-2">
        {STRATEGY_VENUES.map((v) => (
          <li key={v.id}>
            <Link to="/strategy/$venue" params={{ venue: v.id }} className="underline">
              {v.label}
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
