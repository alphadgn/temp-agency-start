import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { robinhoodStatus } from "@/lib/venues.functions";
import { VenueSurface } from "@/components/VenueSurface";

/**
 * Shown wherever Robinhood is selected while no key is stored, so nothing
 * silently does nothing. Renders nothing once a key is connected.
 */
export function RobinhoodNotConnected({ className }: { className?: string }) {
  const read = useServerFn(robinhoodStatus);
  const q = useQuery({ queryKey: ["robinhood-status"], queryFn: () => read() });
  if (!q.data || q.data.connected) return null;
  return (
    <VenueSurface venue="robinhood" as="p" className={`border-2 border-line p-2 font-mono text-xs ${className ?? ""}`}>
      Robinhood: not connected. Add your Robinhood Crypto API key on{" "}
      <Link to="/live-trading" hash="robinhood">
        Live Trading Settings
      </Link>
      . Until then nothing is traded on Robinhood.
    </VenueSurface>
  );
}
