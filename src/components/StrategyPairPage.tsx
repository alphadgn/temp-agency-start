import { Link } from "@tanstack/react-router";

import { SectionTabs } from "@/components/SectionTabs";
import { StrategySourcePage } from "@/components/StrategySourcePage";
import { GroupStrategyPage } from "@/components/GroupStrategyPage";
import { HedgePointSection } from "@/components/HedgePointSection";
import { VenueSurface } from "@/components/VenueSurface";
import { VenueRulesTable } from "@/components/VenueRulesTable";
import { CategoryHealthPanel } from "@/components/CategoryHealthPanel";
import { CategoryRulesCard } from "@/components/CategoryRulesCard";
import { Back2TheFuturePanel } from "@/components/Back2TheFuturePanel";
import { BacktestChart } from "@/components/BacktestChart";
import { useSelectAccent } from "@/lib/accent";
import { EntryScorePanel } from "@/components/EntryScorePanel";
import { PaperTournamentPanel } from "@/components/PaperTournamentPanel";
import { PlaybookPanel } from "@/components/PlaybookPanel";
import { PredictionMarketsOptIn } from "@/components/PredictionMarketsOptIn";
import {
  strategiesFor,
  strategyCategoryById,
  strategyVenueById,
  venuesOffering,
} from "@/domain/strategy-sources";
import { sourceVisible } from "@/domain/trading-type";
import { TradingTypeFilterBar } from "@/components/TradingTypeFilter";
import { ThinkTankPanel } from "@/components/ThinkTankPanel";
import { useTradingTypeFilter } from "@/components/useTradingType";

/**
 * One Strategy page: a venue and a category from the registry. Shows only
 * that pair's strategies, or, when the venue does not offer the category,
 * which venue does. Nothing can be armed on a "not on this venue" page.
 */
export function StrategyPairPage({ venueId, categoryId }: { venueId: string; categoryId: string }) {
  const venue = strategyVenueById(venueId);
  const category = strategyCategoryById(categoryId);
  // Picking a venue in the Strategy menu sets the app-wide accent (saved for the holder).
  useSelectAccent(venue?.id ?? "");
  const [filter, setFilter] = useTradingTypeFilter();
  if (!venue || !category) return null;
  const listed = strategiesFor(venue.id, category.id);
  const sources = listed.filter((s) => sourceVisible(s.id, s.template, filter));
  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <SectionTabs section="agency" />
      <h1 className="text-2xl">
        Strategy: {venue.label} · {category.label}
      </h1>
      <TradingTypeFilterBar filter={filter} onChange={setFilter} />
      {listed.length === 0 ? (
        <NotOffered venueId={venue.id} categoryId={category.id} />
      ) : sources.length === 0 ? (
        <p className="panel mt-4 p-3 text-sm">No strategy in this category matches that trading type. Futures and options have no house strategy yet. Your own strategies stay on User data.</p>
      ) : (
        <>
          <ThinkTankPanel />
          <p className="mt-2 max-w-2xl text-sm text-ink-muted">
            A strategy places nothing until you press Go live or Go paper on it. Other venues and categories are in the
            Strategy menu above.
          </p>
          {sources.map((s) =>
            s.template === "hedge" ? (
              <div key={s.id}>
                <HedgePointSection source={s} />
                {s.id === "the-hedge-point-flow" && <Back2TheFuturePanel strategy="hedge" />}
              </div>
            ) : s.template === "perps" || s.template === "prediction" ? (
              <GroupStrategyPage key={s.id} source={s} />
            ) : (
              <div key={s.id}>
                <StrategySourcePage source={s} />
                {s.id === "kraken" && (
                  <>
                    <Back2TheFuturePanel strategy="reentry" />
                    <Back2TheFuturePanel strategy="pullback" />
                  </>
                )}
              </div>
            ),
          )}
          {venue.id === "kraken" && category.id === "crypto" && <EntryScorePanel kind="spot" />}
          {venue.id === "kalshi" && category.id === "prediction" && <PredictionMarketsOptIn />}
          {venue.id === "kalshi" && <EntryScorePanel kind="prediction" />}
          <PlaybookPanel />
          <PaperTournamentPanel />
          <BacktestChart defaultVenue={venue.id} />
          <CategoryRulesCard group={category.id} />
          {(venue.id === "kraken" || venue.id === "robinhood" || venue.id === "kalshi") && <VenueRulesTable venue={venue.id} />}
          <CategoryHealthPanel group={category.id} />
        </>
      )}
    </main>
  );
}

function NotOffered({ venueId, categoryId }: { venueId: string; categoryId: string }) {
  const venue = strategyVenueById(venueId)!;
  const category = strategyCategoryById(categoryId)!;
  const offering = venuesOffering(category.id);
  return (
    <VenueSurface venue={venue.colour} className="panel mt-6 p-4" id="not-offered">
      <h2 className="text-xl">
        {category.label}: not on {venue.name} yet
      </h2>
      <p className="mt-2 text-sm">
        {venue.name} does not offer {category.label} in this app, so there is no strategy here and nothing can be armed
        on this page.
      </p>
      {offering.length > 0 ? (
        <p className="mt-2 text-sm">
          {category.label} is offered on{" "}
          {offering.map((v, i) => (
            <span key={v.id}>
              {i > 0 && (i === offering.length - 1 ? " and " : ", ")}
              <Link to="/strategy/$venue/$category" params={{ venue: v.id, category: category.id }} className="underline">
                {v.label} · {category.label}
              </Link>
            </span>
          ))}
          .
        </p>
      ) : (
        <p className="mt-2 text-sm">No venue in this app offers {category.label} yet.</p>
      )}
    </VenueSurface>
  );
}
