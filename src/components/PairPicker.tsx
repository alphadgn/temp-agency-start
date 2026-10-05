import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { krakenPairList } from "@/lib/kraken.functions";
import { cn } from "@/lib/utils";
import { venueSelectedClass } from "@/lib/venue-style";

/** Kraken spells Bitcoin XBT and Dogecoin XDG; people know them as BTC and DOGE. */
export function pairLabel(id: string): string {
  return id
    .replace(/^XBT\//, "BTC/")
    .replace(/\/XBT$/, "/BTC")
    .replace(/^XDG\//, "DOGE/");
}

/**
 * Pick the Kraken pairs TEMPs may trade. Nothing picked means every pair is in
 * scope; a picked list restricts trading to exactly those pairs.
 */
export function PairPicker({
  value,
  onChange,
}: {
  value: readonly string[];
  onChange: (next: string[]) => void;
}) {
  const list = useServerFn(krakenPairList);
  const pairs = useQuery({
    queryKey: ["kraken-pairs"],
    queryFn: () => list(),
    staleTime: 3_600_000,
  });
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");

  const shown = useMemo(() => {
    const q = search.trim().toUpperCase().replace(/^BTC/, "XBT");
    const all = pairs.data ?? [];
    return q
      ? all.filter((id) => id.includes(q) || pairLabel(id).includes(search.trim().toUpperCase()))
      : all;
  }, [pairs.data, search]);

  const toggle = (id: string) =>
    onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);

  return (
    <div className="mt-1">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between border-2 border-line bg-bg px-3 py-2 text-left font-mono text-sm"
      >
        <span className={value.length === 0 ? "text-fg-muted" : ""}>
          {value.length === 0
            ? "All pairs (unrestricted)"
            : `${value.length} pair${value.length === 1 ? "" : "s"} picked`}
        </span>
        <span aria-hidden>{open ? "▲" : "▼"}</span>
      </button>

      {value.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {value.map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => toggle(id)}
              className={`border-2 border-line px-2 py-0.5 font-mono text-xs ${venueSelectedClass("kraken")}`}
              title="Remove"
            >
              {pairLabel(id)} ✕
            </button>
          ))}
          <button
            type="button"
            onClick={() => onChange([])}
            className="px-2 py-0.5 font-mono text-xs underline"
          >
            Clear
          </button>
        </div>
      )}

      {open && (
        <div className="mt-2 border-2 border-line bg-bg">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search, e.g. BTC, ETH, SOL"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="characters"
            spellCheck={false}
            className="w-full border-b-2 border-line bg-bg px-3 py-2 font-mono text-sm"
          />
          <ul className="max-h-60 overflow-y-auto">
            {pairs.isLoading && (
              <li className="px-3 py-2 font-mono text-xs">Reading Kraken's pairs…</li>
            )}
            {pairs.error && (
              <li className="px-3 py-2 font-mono text-xs">Kraken's pair list could not be read.</li>
            )}
            {shown.slice(0, 200).map((id) => {
              const picked = value.includes(id);
              return (
                <li key={id}>
                  <label
                    className={cn(
                      "flex cursor-pointer items-center gap-2 px-3 py-1.5 font-mono text-sm",
                      picked && venueSelectedClass("kraken"),
                    )}
                  >
                    <input type="checkbox" checked={picked} onChange={() => toggle(id)} />
                    {pairLabel(id)}
                  </label>
                </li>
              );
            })}
            {pairs.data && shown.length === 0 && (
              <li className="px-3 py-2 font-mono text-xs">No pair matches that.</li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
