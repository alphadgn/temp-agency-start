import { createFileRoute } from "@tanstack/react-router";

/**
 * Chief of Staff listener. It runs only during the pre-scan wake, the five
 * minutes before a bell scan starts, and it does not run during the scan.
 * The retired four-times-daily UTC cycle is not this route's schedule.
 * Authenticated with the managed cron secret before reading or replying on /api/public/grok-relay-mcp.
 * Research only: never places trades, changes strategies, or reads holder records.
 */
export const Route = createFileRoute("/api/public/cron/chief-of-staff-relay")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { authenticateCronRequest } = await import("@/integrations/supabase/cron-auth");
        const authError = await authenticateCronRequest(request);
        if (authError) return authError;

        let thread = "main";
        try {
          const raw = await request.text();
          if (raw.trim()) {
            const parsed = JSON.parse(raw) as { thread?: unknown };
            if (typeof parsed.thread === "string" && parsed.thread.trim()) thread = parsed.thread.trim();
          }
        } catch {
          return new Response("Invalid JSON", { status: 400 });
        }

        const url = new URL(request.url);
        const origin = `${url.protocol}//${url.host}`;
        const { listenerWakeSession } = await import("@/domain/bell-scan");
        if (!listenerWakeSession(Date.now())) {
          return Response.json({
            thread,
            read: 0,
            unanswered: 0,
            replied: 0,
            failed: 0,
            cursor: 0,
            skippedReason: "outside the pre-scan listener wake",
          });
        }
        const { pollChiefOfStaffRelay } = await import("@/lib/chief-of-staff-relay-poll.server");
        const result = await pollChiefOfStaffRelay({ thread, origin });
        const ok = result.failed === 0 && !result.skippedReason;
        const detail = result.skippedReason
          ? `${result.thread}: ${result.skippedReason}`
          : `${result.thread}: read ${result.read}, unanswered ${result.unanswered}, replied ${result.replied}, failed ${result.failed}, cursor #${result.cursor}`;
        try {
          const { logSystemEvent } = await import("@/lib/admin.server");
          await logSystemEvent("cron:chief-of-staff-relay", ok, detail);
        } catch {
          // health log never blocks the scheduled poll
        }
        return Response.json(result);
      },
    },
  },
});