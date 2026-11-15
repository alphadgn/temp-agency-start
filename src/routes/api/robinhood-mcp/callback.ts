import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/robinhood-mcp/callback")({
  server: { handlers: { GET: async ({ request }) => {
    try {
      const { completeConnect } = await import("@/lib/robinhood-mcp-auth.server");
      const destination = await completeConnect(request);
      return new Response(null, { status: 303, headers: { Location: destination, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
    } catch {
      // No code/state/provider error details in logs, redirects, or response bodies.
      return new Response(null, { status: 303, headers: { Location: "/live-trading?robinhood_mcp=failed#robinhood", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
    }
  } } },
});