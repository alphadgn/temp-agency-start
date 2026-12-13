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
import { AssetClassBar } from "@/components/AssetClassBar";
import { assetClassOfCategory } from "@/domain/asset-classes";
import { StrategyDropdownSelector } from "@/components/StrategyDropdownSelector";
import { strategyViews, selectedStrategyView } from "@/domain/strategy-views";
import { useStrategies } from "@/lib/strategies";
import {
  strategiesFor,
  strategyCategoryById,
  strategyVenueById,
  venuesOffering,
} from "@/domain/strategy-sources";

/**
 * One Strategy page: a venue and a category from the registry. Shows only
 * that pair's strategies, or, when the venue does not offer the category,
 * which venue does. Nothing can be armed on a "not on this venue" page.
 */
export function StrategyPairPage({ venueId, categoryId, selectedId = "", anchor = "", onSelect = () => {} }: {
  venueId: string; categoryId: string; selectedId?: string; anchor?: string; onSelect?: (id: string) => void;
}) {
  const strategies = useStrategies();
  const venue = strategyVenueById(venueId);
  const category = strategyCategoryById(categoryId);
  // Picking a venue in the Strategy menu sets the app-wide accent (saved for the holder).
  useSelectAccent(venue?.id ?? "");
  if (!venue || !category) return null;
  const sources = strategiesFor(venue.id, category.id);
  const views = strategyViews(sources, strategies.data ?? []);
  const selected = selectedStrategyView(views, selectedId, anchor);
  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <SectionTabs section="agency" />
      <h1 className="text-2xl">
        Strategy: {venue.label} · {category.label}
      </h1>
      <AssetClassBar selected={assetClassOfCategory(category.id)?.id ?? null} venueId={venue.id} />
      {sources.length === 0 ? (
        <NotOffered venueId={venue.id} categoryId={category.id} />
      ) : (
        <>
          <p className="mt-2 max-w-2xl text-sm text-ink-muted">
            A strategy places nothing until you press Go live or Go paper on it. Other venues and categories are in the
            Strategy menu above.
          </p>
          {strategies.isLoading ? <p className="mt-6 font-mono text-xs">Reading your strategies.</p> : strategies.error ?
            <p className="mt-6 font-mono text-xs text-tie">Your saved strategies could not be read. Refresh to try again.</p> : selected && <>
              <StrategyDropdownSelector views={views} selected={selected} onChange={onSelect} />
              <div key={selected.id}>
                {selected.source.template === "hedge" ? <>
                  <HedgePointSection source={selected.source} selectedStrategy={selected.strategy} />
                  {selected.source.id === "the-hedge-point-flow" && selected.strategy && <Back2TheFuturePanel strategy="hedge" />}
                </> : selected.source.template === "prediction" ? <GroupStrategyPage source={selected.source} /> : <>
                  <StrategySourcePage source={selected.source} selectedStrategy={selected.strategy} />
                  {selected.source.id === "kraken" && selected.strategy && (selected.strategy.kind === "reentry" || selected.strategy.kind === "pullback") &&
                    <Back2TheFuturePanel strategy={selected.strategy.kind} />}
                </>}
              </div>
            </>}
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
