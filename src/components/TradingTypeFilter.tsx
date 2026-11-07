import {
  INSTRUMENT_LABEL,
  INSTRUMENT_TYPES,
  STYLE_LABEL,
  TRADING_STYLES,
  type InstrumentType,
  type TradingStyle,
  type TradingTypeFilter,
} from "@/domain/trading-type";

/** Trading type: a style dropdown, and spot / futures / perpetuals / options. */
export function TradingTypeFilterBar({
  filter,
  onChange,
}: {
  filter: TradingTypeFilter;
  onChange: (next: TradingTypeFilter) => void;
}) {
  const toggle = (id: InstrumentType) => {
    const has = filter.instruments.includes(id);
    const instruments = has
      ? filter.instruments.filter((i) => i !== id)
      : [...filter.instruments, id];
    onChange({ ...filter, instruments });
  };
  return (
    <fieldset className="mt-4 border-2 border-line bg-paper p-3">
      <legend className="stencil px-1 text-xs">Trading type</legend>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <label className="grid min-w-[12rem] gap-1 text-sm">
          <span className="stencil text-[10px] text-ink-muted">Style</span>
          <select
            aria-label="Trading style"
            className="min-h-11 border-2 border-line bg-paper px-2 font-mono text-sm"
            value={filter.style}
            onChange={(e) => onChange({ ...filter, style: e.target.value as TradingStyle | "all" })}
          >
            <option value="all">All styles</option>
            {TRADING_STYLES.map((s) => (
              <option key={s} value={s}>
                {STYLE_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Instrument">
          {INSTRUMENT_TYPES.map((id) => {
            const on = filter.instruments.includes(id);
            return (
              <button
                key={id}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(id)}
                className={`min-h-11 border-2 border-line px-3 font-mono text-xs ${on ? "bg-ink text-paper" : "bg-paper text-ink"}`}
              >
                {INSTRUMENT_LABEL[id]}
              </button>
            );
          })}
        </div>
      </div>
      <p className="mt-2 text-xs text-ink-muted">
        Scalping, day trading and swing trading filter the strategies on this page, the Playbook and
        The Think Tank. The choice is kept in this browser. Futures and options have no house
        strategy yet. Your own strategy builder stays listed.
      </p>
    </fieldset>
  );
}
