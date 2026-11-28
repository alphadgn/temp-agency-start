import { createFileRoute } from "@tanstack/react-router";
export const Route = createFileRoute("/api/public/grok-relay-mcp")({
  server: {
    handlers: {
      ANY: async ({ request }) => {
        const { handleGrokRelayMcpRequest } = await import("@/lib/grok-relay-http.server");
        return handleGrokRelayMcpRequest(request);
      },
    },
  },
});
