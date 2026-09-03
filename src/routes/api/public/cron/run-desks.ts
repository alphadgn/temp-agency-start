import { createFileRoute } from "@tanstack/react-router";

/**
 * The schedule's only entry point. It is public by placement, so the shared
 * secret is checked here before anything reads a row. It calls exactly the
 * desk run the holder's own button calls: it may propose, and there is no path
 * from here to a placed order.
 */
export const Route = createFileRoute("/api/public/cron/run-desks")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const given = request.headers.get("x-cron-secret");
        if (!given) return new Response("Unauthorized", { status: 401 });

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

        // Two accepted callers: the platform's own cron secret, and the
        // schedule's token, which lives only in the database.
        const platformSecret = process.env["LOVABLE_CRON_SECRET"] ?? null;
        let allowed = platformSecret !== null && given === platformSecret;
        if (!allowed) {
          const { data: cfg } = await supabaseAdmin
            .from("service_config")
            .select("value")
            .eq("key", "cron_token")
            .maybeSingle();
          allowed = cfg?.value !== undefined && given === cfg.value;
        }
        if (!allowed) return new Response("Unauthorized", { status: 401 });
        const { runDeskFor } = await import("@/lib/desk-run.server");

        const now = Date.now();
        const url = new URL(request.url);
        const origin = `${url.protocol}//${url.host}`;

        const { data: rows, error } = await supabaseAdmin
          .from("automation_settings")
          .select("user_id,interval_minutes,mode,last_run_at")
          .eq("enabled", true);
        if (error) return new Response(error.message, { status: 500 });

        const due = (rows ?? []).filter((r) => {
          const last = r.last_run_at ? Date.parse(r.last_run_at) : 0;
          return now - last >= (r.interval_minutes ?? 30) * 60_000;
        });

        const results: { userId: string; proposed?: number; error?: string }[] = [];
        for (const row of due) {
          try {
            const outcome = await runDeskFor({
              supabase: supabaseAdmin,
              userId: row.user_id,
              mode: row.mode === "live" ? "live" : "paper",
              now: Date.now(),
              origin,
            });
            results.push({ userId: row.user_id, proposed: outcome.proposed });
          } catch (e) {
            results.push({
              userId: row.user_id,
              error: e instanceof Error ? e.message : "the run did not complete",
            });
          }
          await supabaseAdmin
            .from("automation_settings")
            .update({ last_run_at: new Date().toISOString() })
            .eq("user_id", row.user_id);
        }

        return Response.json({ checked: rows?.length ?? 0, ran: results.length, results });
      },
    },
  },
});
