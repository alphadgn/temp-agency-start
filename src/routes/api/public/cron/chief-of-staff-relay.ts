import { createFileRoute } from "@tanstack/react-router";

/**
 * Bell-anchored listener. London and New York wakes are `48,50 6,7 * * *` and
 * `18,20 13,14 * * *` UTC so both daylight-saving offsets are covered. The
 * handler runs the relay only in the two minutes before a scan, and runs the
 * scan only in the ten minutes before the bell. It does not run every minute.
 * Research only: never places trades or changes an armed strategy. The relay poll does not read holder records.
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
        const { bellWakeKind } = await import("@/domain/bell-scans");
        const kind = bellWakeKind(Date.now());
        if (kind === "pipeline") {
          const { runThinkTankCycleIfDue } = await import("@/lib/think-tank-cycle.server");
          const cycle = await runThinkTankCycleIfDue(Date.now());
          try {
            const { logSystemEvent } = await import("@/lib/admin.server");
            await logSystemEvent("cron:bell-scan", cycle.errors.length === 0 && cycle.status !== "failed", `${cycle.slot} ${cycle.status}`);
          } catch {
            // health log never blocks the scan
          }
          return Response.json({ kind, ...cycle });
        }
        if (kind !== "listener") return Response.json({ kind, ran: false });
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