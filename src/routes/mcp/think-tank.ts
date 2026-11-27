import { createFileRoute } from "@tanstack/react-router";

/**
 * Muse Think Tank MCP. Streamable HTTP only. Bearer token, not holder OAuth.
 * The holder /mcp route is a separate server and is not used here.
 */
export const Route = createFileRoute("/mcp/think-tank")({
  server: {
    handlers: {
      ANY: async ({ request }) => {
        const { handleThinkTankMcp } = await import("@/lib/muse-think-tank-mcp.server");
        return handleThinkTankMcp(request);
      },
    },
  },
});
