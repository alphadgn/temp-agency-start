import { createFileRoute } from "@tanstack/react-router";

import { COLLECTION_SIZE, portraitUrls } from "@/domain/token";

/**
 * Portrait proxy. Public IPFS gateways are slow enough that a browser-side
 * timeout gives up before the bytes arrive, which is why portraits looked
 * missing. The server walks the same gateway list with a long timeout and
 * hands the browser one fast, cacheable image.
 *
 * It reads a public collection image and nothing else: no credentials, no
 * user data, no side effects.
 */

const GATEWAY_TIMEOUT_MS = 25_000;

export const Route = createFileRoute("/api/public/temp-image/$id")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const tokenId = Number(params.id);
        if (!Number.isInteger(tokenId) || tokenId < 1 || tokenId > COLLECTION_SIZE) {
          return new Response("No such token id", { status: 404 });
        }

        const tried: string[] = [];
        for (const url of portraitUrls(tokenId)) {
          try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), GATEWAY_TIMEOUT_MS);
            const upstream = await fetch(url, { signal: controller.signal });
            clearTimeout(timer);
            const type = upstream.headers.get("content-type") ?? "";
            if (!upstream.ok || !upstream.body || !type.startsWith("image/")) {
              tried.push(`${url} → ${upstream.status}`);
              continue;
            }
            return new Response(upstream.body, {
              status: 200,
              headers: {
                "content-type": type,
                "cache-control": "public, max-age=604800, immutable",
              },
            });
          } catch {
            tried.push(`${url} → no answer`);
          }
        }
        return new Response(`No gateway served this portrait. ${tried.join("; ")}`, {
          status: 502,
          headers: { "cache-control": "no-store" },
        });
      },
    },
  },
});
