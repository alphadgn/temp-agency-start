import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { getAutomation, setVenue, type VenueChoice } from "@/lib/automation.functions";
import { robinhoodStatus } from "@/lib/venues.functions";
import { cn } from "@/lib/utils";
import { venueSelectedClass } from "@/lib/venue-style";
import { RobinhoodNotConnected } from "@/components/RobinhoodNotConnected";

/**
 * Which market the TEMPs work. The holder can change it at any time and the
 * next run reads it; a switched-off venue is not even read.
 */

const CHOICES: readonly { key: VenueChoice; label: string; body: string }[] = [
  {
    key: "polymarket",
    label: "Prediction market",
    body: "Crypto threshold questions on Polymarket.",
  },
  { key: "kraken", label: "Kraken", body: "Spot pairs on Kraken. Buy only, no leverage." },
  { key: "robinhood", label: "Robinhood", body: "Spot pairs on Robinhood. Buy only, no leverage." },
  {
    key: "both",
    label: "All",
    body: "Prediction market plus spot, each spot buy placed where it is cheapest after fees.",
  },
];

export function VenueSwitch({ className }: { className?: string }) {
  const read = useServerFn(getAutomation);
  const write = useServerFn(setVenue);
  const settings = useQuery({ queryKey: ["automation"], queryFn: () => read() });
  const rhRead = useServerFn(robinhoodStatus);
  const robinhood = useQuery({ queryKey: ["robinhood-status"], queryFn: () => rhRead() });

  const [choice, setChoice] = useState<VenueChoice>("both");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (settings.data) setChoice(settings.data.venue);
  }, [settings.data]);

  const pick = async (next: VenueChoice) => {
    setChoice(next);
    setBusy(true);
    setProblem(null);
    try {
      await write({ data: { venue: next } });
      await settings.refetch();
    } catch (e) {
      if (settings.data) setChoice(settings.data.venue);
      setProblem(e instanceof Error ? e.message : "That could not be changed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={cn("panel p-4", className)}>
      <h2 className="text-xl">Which market they trade</h2>
      <p className="mt-1 text-sm">
        Switch whenever you like. It takes effect on the next run, and nothing already decided
        changes.
      </p>
      <div className="mt-3 grid grid-cols-4 gap-1">
        {CHOICES.map((c) => (
          <button
            key={c.key}
            type="button"
            disabled={busy}
            aria-pressed={choice === c.key}
            onClick={() => void pick(c.key)}
            className={cn(
              "stencil min-h-8 border-2 border-line px-1 py-1 text-[9px] leading-tight tracking-normal hard-sm disabled:opacity-40 sm:text-xs",
              choice === c.key ? venueSelectedClass(c.key) : "bg-paper",
            )}
          >
            {c.label}
          </button>
        ))}
      </div>
      <p className="mt-2 font-mono text-xs text-ink-muted">
        {CHOICES.find((c) => c.key === choice)?.body}
      </p>
      {(choice === "robinhood" || choice === "both") && robinhood.data && !robinhood.data.connected && (
        <RobinhoodNotConnected className="mt-2" />
      )}
      {problem && (
        <p className="mt-2 border-2 border-tie p-2 font-mono text-xs" role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}
