import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

const requestSchema = z.object({ session: z.enum(["london", "new_york"]) });

/** Separate bell schedules, timezone-filtered; no holder execution or credential reads. */
export const Route = createFileRoute("/api/public/cron/bell-scans")({
  server: { handlers: { POST: async ({ request }) => {
    const { authenticateCronRequest } = await import("@/integrations/supabase/cron-auth");
    const denied = await authenticateCronRequest(request);
    if (denied) return denied;
    const body = requestSchema.safeParse(await request.json().catch(() => null));
    if (!body.success) return new Response("Invalid request", { status: 400 });
    const now = Date.now();
    const { dueBell } = await import("@/domain/bell-run");
    const bell = dueBell(now);
    if (!bell || bell.session !== body.data.session) return Response.json({ queued: false, reason: "outside_session_window" });
    const { wakeBellScan } = await import("@/lib/bell-run.server");
    const queued = await wakeBellScan(now, "bell_schedule");
    return Response.json({ queued, slot: bell.slotKey });
  } } },
});
