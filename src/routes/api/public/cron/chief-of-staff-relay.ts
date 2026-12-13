import { createFileRoute } from "@tanstack/react-router";

/**
 * Bell-lead Chief of Staff relay wake (`20,50 6,7,13,14 * * *` UTC), every day
 * including weekends and holidays. The job is `temp-agency-chief-of-staff-relay`.
 * During a scan's lead and review the route starts the in-app pipeline, including
 * the Chief review, and does not poll the relay. A wake outside that window does
 * not open the bell's cycle. Research only: never places trades or reads credentials.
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
        const now = Date.now();
        const { relayShouldYieldToScan } = await import("@/domain/bell-scans");
        if (relayShouldYieldToScan(now)) {
          const { runThinkTankCycleIfDue } = await import("@/lib/think-tank-cycle.server");
          const cycle = await runThinkTankCycleIfDue(now);
          return Response.json({ ...cycle, skippedReason: "bell scan window", thread });
        }
        const { runThinkTankCycleIfDue } = await import("@/lib/think-tank-cycle.server");
        await runThinkTankCycleIfDue(now);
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