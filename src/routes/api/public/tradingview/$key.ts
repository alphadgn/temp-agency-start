import { createFileRoute } from "@tanstack/react-router";

/**
 * TradingView alert receiver. The secret is the last path segment because
 * TradingView cannot send custom headers. Stores the alert and answers; it
 * has no order, proposal or paper path. Responses never say why a request
 * was refused beyond a generic word, and the key is never logged.
 */
export const Route = createFileRoute("/api/public/tradingview/$key")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        const { SIGNAL_MAX_BODY_BYTES } = await import("@/domain/signal-intake");
        const declared = Number(request.headers.get("content-length"));
        const declaredBytes = Number.isFinite(declared) && declared > 0 ? declared : null;
        // An oversized message is not read into memory.
        const body = declaredBytes !== null && declaredBytes > SIGNAL_MAX_BODY_BYTES ? "" : await request.text().catch(() => "");
        try {
          const { receiveSignal, signalIntakeDb, signalIntakeDeps } = await import("@/lib/signal-intake.server");
          const result = await receiveSignal(signalIntakeDeps(await signalIntakeDb()), {
            key: params.key, contentType: request.headers.get("content-type"), declaredBytes, body, now: Date.now(),
          });
          if (result.http === 401) return new Response("Unauthorized", { status: 401 });
          return Response.json({ received: result.http === 202 }, { status: result.http });
        } catch (e) {
          console.error("[tradingview] intake failed", e instanceof Error ? e.message : "unknown");
          return new Response("Unavailable", { status: 503 });
        }
      },
    },
  },
});
