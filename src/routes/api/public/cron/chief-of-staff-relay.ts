import { createFileRoute } from "@tanstack/react-router";

/**
 * Four-times-daily Chief of Staff relay schedule (00:00, 06:00, 12:00, 18:00 UTC).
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