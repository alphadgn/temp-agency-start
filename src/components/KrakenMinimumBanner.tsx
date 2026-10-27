import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { krakenMinimumBanner } from "@/lib/desk-banners.functions";

/** Amber banner on My Desk when the armed stake is under Kraken's minimum order. */
export function KrakenMinimumBanner() {
  const read = useServerFn(krakenMinimumBanner);
  const q = useQuery({ queryKey: ["kraken-minimum-banner"], queryFn: () => read({ data: undefined }), refetchInterval: 5 * 60_000 });
  if (!q.data?.text) return null;
  return (
    <div role="alert" className="mb-4 border-2 border-line bg-amber p-3 font-mono text-xs text-ink shadow-[4px_4px_0_0_var(--line)]">
      <p className="font-bold">{q.data.text}</p>
      <p className="mt-1">
        Per pair, from the desk's own checks in the last 24 hours (Kraken's minimum order plus a fee buffer):{" "}
        {q.data.pairs.map((p) => `${p.pair} $${p.neededUsd.toFixed(2)}`).join(", ")}. The stake is your setting on the Strategy page; the app has not changed it.
      </p>
    </div>
  );
}
