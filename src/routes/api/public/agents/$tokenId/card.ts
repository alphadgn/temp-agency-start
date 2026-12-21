import { createFileRoute } from "@tanstack/react-router";

/**
 * The public agent card a holder registers through the ERC-8217 adapter (its
 * address is stored as the agent URI on the ERC-8004 identity registry).
 * Public facts only: the TEMP, its picture and its current agent id. Nothing a
 * holder typed and nothing about a holder is ever served here.
 */
export const Route = createFileRoute("/api/public/agents/$tokenId/card")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const { agentCard, validTokenId } = await import("@/domain/agent-registry");
        const tokenId = /^\d{1,4}$/.test(params.tokenId) ? Number(params.tokenId) : NaN;
        if (!validTokenId(tokenId)) return new Response("No such token id", { status: 404 });
        const { currentAgentId } = await import("@/lib/agent-registry.server");
        let agentId: number | null;
        try {
          agentId = await currentAgentId(tokenId);
        } catch {
          return new Response("The agent record could not be read.", { status: 503, headers: { "cache-control": "no-store" } });
        }
        let image: string | null = null;
        try {
          const { alchemyConfigured, alchemyImage } = await import("@/lib/alchemy.server");
          if (alchemyConfigured()) image = await alchemyImage(tokenId);
        } catch {
          image = null;
        }
        return Response.json(agentCard(tokenId, agentId, image), {
          headers: { "cache-control": "public, max-age=60", "access-control-allow-origin": "*" },
        });
      },
    },
  },
});
