import { createFileRoute } from "@tanstack/react-router";

/**
 * Runs the Category health agent now (read-only reviews). Same callers as
 * run-desks: the platform cron secret or the schedule token stored in the
 * database, compared in constant time. Places nothing.
 */
export const Route = createFileRoute("/api/public/cron/category-health")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const given = request.headers.get("x-cron-secret");
        if (!given) return new Response("Unauthorized", { status: 401 });
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { timingSafeEqual } = await import("node:crypto");
        const same = (a: string, b: string) => {
          const x = Buffer.from(a);
          const y = Buffer.from(b);
          return x.length === y.length && timingSafeEqual(x, y);
        };
        const platform = process.env["LOVABLE_CRON_SECRET"] ?? null;
        let allowed = platform !== null && same(given, platform);
        if (!allowed) {
          const { data: cfg } = await supabaseAdmin.from("service_config").select("value").eq("key", "cron_token").maybeSingle();
          allowed = cfg?.value !== undefined && same(given, cfg.value);
        }
        if (!allowed) return new Response("Unauthorized", { status: 401 });
        const { runCategoryHealth } = await import("@/lib/category-health.server");
        const out = await runCategoryHealth(Date.now());
        return Response.json(out);
      },
    },
  },
});
