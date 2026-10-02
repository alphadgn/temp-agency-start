import { createFileRoute } from "@tanstack/react-router";

/**
 * Token metadata (name and traits), as tokenURI on the contract points to it.
 * A public collection read: no credentials, no user data, no side effects.
 */
export const Route = createFileRoute("/api/public/temp-meta/$id")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const { tokenMetadata, validTokenId } = await import("@/lib/token-media.server");
        const tokenId = validTokenId(params.id);
        if (tokenId === null) return new Response("No such token id", { status: 404 });
        const meta = await tokenMetadata(tokenId);
        if (!meta) {
          return new Response("No gateway served this token's metadata.", {
            status: 502,
            headers: { "cache-control": "no-store" },
          });
        }
        return Response.json(
          {
            name: meta.name,
            description: meta.description,
            image: meta.image,
            attributes: meta.traits,
          },
          { headers: { "cache-control": "public, max-age=86400, s-maxage=604800" } },
        );
      },
    },
  },
});
