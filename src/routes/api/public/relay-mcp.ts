import { createFileRoute } from "@tanstack/react-router";

/**
 * Muse <-> Claude MCP relay (Streamable HTTP, JSON responses).
 * Public by placement under /api/public/*; every POST verifies RELAY_TOKEN
 * in constant time before touching relay_messages.
 */
export const Route = createFileRoute("/api/public/relay-mcp")({
  server: {
    handlers: {
      ANY: async ({ request }) => {
        const { handleRelayMcp } = await import("@/lib/relay-mcp.server");
        return handleRelayMcp(request);
      },
    },
  },
});