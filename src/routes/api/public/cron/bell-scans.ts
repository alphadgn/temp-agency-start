import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

const requestSchema = z.object({ session: z.enum(["london", "new_york"]).optional() });

/**
 * Bell lead wakes. A body may name the session; an empty body uses the bell
 * that is due. Accepts the platform bearer and the schedule's x-cron-secret.
 * No holder execution or credential reads.
 */
export const Route = createFileRoute("/api/public/cron/bell-scans")({
  server: { handlers: { POST: async ({ request }) => {
    if (request.headers.get("x-cron-secret")) {
      const { cronAllowed } = await import("@/lib/cron-auth.server");
      if (!(await cronAllowed(request))) return new Response("Unauthorized", { status: 401 });
    } else {
      const { authenticateCronRequest } = await import("@/integrations/supabase/cron-auth");
      const denied = await authenticateCronRequest(request);
      if (denied) return denied;
    }
    const body = requestSchema.safeParse(await request.json().catch(() => ({})));
    if (!body.success) return new Response("Invalid request", { status: 400 });
    const now = Date.now();
    const { dueBell } = await import("@/domain/bell-run");
    const bell = dueBell(now);
    if (!bell || (body.data.session !== undefined && bell.session !== body.data.session)) {
      return Response.json({ queued: false, reason: "outside_session_window" });
    }
    const { wakeBellScan } = await import("@/lib/bell-run.server");
    const queued = await wakeBellScan(now, "bell_schedule");
    return Response.json({ queued, slot: bell.slotKey });
  } } },
});
