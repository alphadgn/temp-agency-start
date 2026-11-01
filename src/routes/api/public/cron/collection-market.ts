import { createFileRoute } from "@tanstack/react-router";

/**
 * Every 10 minutes: read the TEMP collection's OpenSea stats, floor history
 * and new sales into server-only tables. Public by placement, so the shared
 * secret is checked first. It reads public market data only and can never
 * reach a trade, a wallet or a holder's record.
 */
export const Route = createFileRoute("/api/public/cron/collection-market")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { cronAllowed } = await import("@/lib/cron-auth.server");
        if (!(await cronAllowed(request))) return new Response("Unauthorized", { status: 401 });
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { refreshCollectionMarket } = await import("@/lib/opensea.server");
        const out = await refreshCollectionMarket(supabaseAdmin, Date.now());
        try {
          const { logSystemEvent } = await import("@/lib/admin.server");
          if (!out.skipped) {
            await logSystemEvent(
              "cron:collection-market",
              out.configured && !out.error,
              !out.configured ? "OpenSea key not set" : out.error ?? `${out.newSales ?? 0} sales, ${out.floorPoints ?? 0} floor points`,
            );
          }
        } catch {
          // health log never blocks the read
        }
        return Response.json(out);
      },
    },
  },
});
