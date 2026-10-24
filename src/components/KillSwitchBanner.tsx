import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { readKillSwitchBanner } from "@/lib/site.functions";

/** Shown to everyone while the operator has paused live order placement app-wide. */
export function KillSwitchBanner() {
  const readFn = useServerFn(readKillSwitchBanner);
  const { data } = useQuery({
    queryKey: ["kill-switch"],
    queryFn: () => readFn(),
    refetchInterval: 60_000,
  });
  if (!data?.active) return null;
  return (
    <div role="status" className="border-b-2 border-line bg-amber px-4 py-2 text-center font-mono text-xs text-ink">
      LIVE ORDER PLACEMENT IS PAUSED APP-WIDE. No live orders are being sent. Paper trading continues.
      {data.reason ? ` Reason: ${data.reason}` : ""}
    </div>
  );
}
