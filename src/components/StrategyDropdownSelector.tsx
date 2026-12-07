import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { StrategyView } from "@/domain/strategy-views";

export function StrategyDropdownSelector({ views, selected, onChange }: {
  views: readonly StrategyView[];
  selected: StrategyView;
  onChange: (id: string) => void;
}) {
  return (
    <section className="panel mt-6 min-w-0 p-4" aria-label="Strategy selection">
      <label htmlFor="strategy-view" className="stencil block text-ink-muted">Select strategy</label>
      <Select value={selected.id} onValueChange={onChange}>
        <SelectTrigger id="strategy-view" className="mt-2 h-auto min-h-12 rounded-[2px] border-2 border-line bg-paper font-mono text-xs text-ink hard-sm whitespace-normal text-left [&>span]:line-clamp-none [&>span]:min-w-0 [&>span]:break-words [&>svg]:shrink-0">
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="max-w-[calc(100vw-2rem)] rounded-[2px] border-2 border-line bg-paper text-ink">
          {views.map((view) => <SelectItem key={view.id} value={view.id} className="min-h-11 max-w-full whitespace-normal break-words font-mono text-xs">{view.label}</SelectItem>)}
        </SelectContent>
      </Select>
      <p className="mt-2 text-xs text-ink-muted">Only the selected strategy is shown. Selecting a view does not arm it or change trading.</p>
    </section>
  );
}