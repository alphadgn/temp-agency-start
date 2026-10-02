import { createFileRoute } from "@tanstack/react-router";

/**
 * Portrait proxy. The image is the one the token's own metadata names
 * (tokenURI on the contract, then `image`), fetched server-side through the
 * gateway list, Filebase first, and handed to the browser as one fast,
 * cacheable image.
 *
 * It reads a public collection image and nothing else: no credentials, no
 * user data, no side effects.
 */

export const Route = createFileRoute("/api/public/temp-image/$id")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const { fetchFirst, portraitSources, validTokenId } =
          await import("@/lib/token-media.server");
        const tokenId = validTokenId(params.id);
        if (tokenId === null) return new Response("No such token id", { status: 404 });

        const { res, tried } = await fetchFirst(await portraitSources(tokenId), (r) =>
          (r.headers.get("content-type") ?? "").startsWith("image/"),
        );
        if (res?.body) {
          return new Response(res.body, {
            status: 200,
            headers: {
              "content-type": res.headers.get("content-type") ?? "image/png",
              "cache-control": "public, max-age=604800, immutable",
            },
          });
        }
        return new Response(`No gateway served this portrait. ${tried.join("; ")}`, {
          status: 502,
          headers: { "cache-control": "no-store" },
        });
      },
    },
  },
});
