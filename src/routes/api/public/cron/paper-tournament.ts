import { createFileRoute } from "@tanstack/react-router";

/**
 * The paper tournament's minute schedule. Public by placement, so the shared
 * secret is checked before anything reads a row. Paper only: it can never
 * reach a venue order, and the holder's Pause/Stop does not halt it.
 */
export const Route = createFileRoute("/api/public/cron/paper-tournament")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { cronAllowed } = await import("@/lib/cron-auth.server");
        if (!(await cronAllowed(request))) return new Response("Unauthorized", { status: 401 });
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { tickAllTournaments } = await import("@/lib/paper-tournament.server");
        const out = await tickAllTournaments(supabaseAdmin, Date.now());
        try {
          const { logSystemEvent } = await import("@/lib/admin.server");
          const failed = out.results.filter((r) => (r as { error?: unknown }).error).length;
          await logSystemEvent("cron:paper-tournament", failed === 0, `${out.accounts} accounts, ${failed} failed`);
        } catch {
          // health log never blocks the tick
        }
        return Response.json(out);
      },
    },
  },
});
