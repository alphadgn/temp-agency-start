import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { robinhoodStatus } from "@/lib/venues.functions";
import { VenueSurface } from "@/components/VenueSurface";
import { robinhoodMcpStatus } from "@/lib/robinhood-mcp.functions";

/**
 * Shown wherever Robinhood is selected while no key is stored, so nothing
 * silently does nothing. Renders nothing once a key is connected.
 */
export function RobinhoodNotConnected({ className }: { className?: string }) {
  const read = useServerFn(robinhoodStatus);
  const q = useQuery({ queryKey: ["robinhood-status"], queryFn: () => read() });
  const readMcp = useServerFn(robinhoodMcpStatus);
  const mcp = useQuery({ queryKey: ["robinhood-mcp-status"], queryFn: () => readMcp() });
  if (!q.data || q.data.connected) return null;
  return (
    <VenueSurface venue="robinhood" as="p" className={`border-2 border-line p-2 font-mono text-xs ${className ?? ""}`}>
      Robinhood crypto: not connected. Add your Crypto API key for crypto pairs, or connect Agentic (MCP) OAuth for equities on{" "}
      <Link to="/live-trading" hash="robinhood">
        Live Trading Settings
      </Link>
      . {mcp.data?.connected ? "Agentic is connected for equities, not crypto pairs." : "Neither connection is confirmed for this panel."} Agentic does not replace the Crypto API key.
    </VenueSurface>
  );
}
