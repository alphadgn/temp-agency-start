import { createFileRoute } from "@tanstack/react-router";

/**
 * The schedule's only entry point. It is public by placement, so the shared
 * secret is checked here before anything reads a row. It calls exactly the
 * desk run the holder's own button calls. A paused or stopped holder is
 * skipped inside the run. With Automatic on, the run places through the same
 * server decision step the approval button uses.
 */
export const Route = createFileRoute("/api/public/cron/run-desks")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const given = request.headers.get("x-cron-secret");
        if (!given) return new Response("Unauthorized", { status: 401 });

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { timingSafeEqual } = await import("node:crypto");

        // Constant-time: a length-or-prefix comparison leaks the secret one
        // character at a time to anything that can measure the answer.
        const sameSecret = (a: string, b: string) => {
          const x = Buffer.from(a);
          const y = Buffer.from(b);
          return x.length === y.length && timingSafeEqual(x, y);
        };

        // Two accepted callers: the platform's own cron secret, and the
        // schedule's token, which lives only in the database.
        const platformSecret = process.env["LOVABLE_CRON_SECRET"] ?? null;
        let allowed = platformSecret !== null && sameSecret(given, platformSecret);
        if (!allowed) {
          const { data: cfg } = await supabaseAdmin
            .from("service_config")
            .select("value")
            .eq("key", "cron_token")
            .maybeSingle();
          allowed = cfg?.value !== undefined && sameSecret(given, cfg.value);
        }
        if (!allowed) return new Response("Unauthorized", { status: 401 });
        const { runScheduledAgents } = await import("@/lib/agent-schedule.server");

        const now = Date.now();
        const url = new URL(request.url);
        const origin = `${url.protocol}//${url.host}`;

        // Training first, for every holder with a schedule row, on or off: a
        // hired Intern trains itself until it is promoted to a desk that trades.
        const { trainHolder, liveBoard } = await import("@/lib/training.server");
        const board = liveBoard(now);
        const { data: holders } = await supabaseAdmin.from("automation_settings").select("user_id");
        let trained = 0;
        for (const h of holders ?? []) {
          try {
            const t = await trainHolder({ supabase: supabaseAdmin, userId: h.user_id, now, board });
            trained += t.promoted.length;
          } catch (e) {
            console.error("[training]", h.user_id, e instanceof Error ? e.message : e);
          }
        }

        const { data: rows, error } = await supabaseAdmin
          .from("automation_settings")
          .select("user_id,interval_minutes,mode,venue,last_run_at")
          .eq("enabled", true);
        if (error) return new Response(error.message, { status: 500 });


        // Playbook first: every tick matches each holder's Active entries
        // (always taken on paper; for live, queued so the desk run below sizes
        // it within the armed strategy's caps and sends it for approval).
        // Never touches a strategy or an open trade.
        try {
          const { data: pb } = await supabaseAdmin.from("playbook_entries").select("user_id").eq("status", "active");
          const { matchPlaybook } = await import("@/lib/playbook.server");
          for (const u of new Set((pb ?? []).map((r) => r.user_id))) {
            try {
              await matchPlaybook(supabaseAdmin, u, Date.now());
            } catch (e) {
              console.error("[playbook]", u, e instanceof Error ? e.message : e);
            }
          }
        } catch (e) {
          console.error("[playbook]", e instanceof Error ? e.message : e);
        }

        const results: { userId: string; proposed?: number; error?: string; skipped?: string }[] = [];
        for (const row of (rows ?? []).slice(0, 20)) {
          try {
            const outcome = await runScheduledAgents({
              supabase: supabaseAdmin,
              userId: row.user_id,
              mode: "live",
              now: Date.now(),
              origin,
              venue:
                row.venue === "polymarket" || row.venue === "kraken" || row.venue === "robinhood" ? row.venue : "both",
            });
            results.push({ userId: row.user_id, proposed: outcome.proposed });
          } catch (e) {
            results.push({
              userId: row.user_id,
              error: e instanceof Error ? e.message : "the run did not complete",
            });
          }
        }

        // 24-hour risk review: holders whose newest review is a day old, two per tick.
        try {
          const { checkSuggestionResearch } = await import("@/lib/suggestion-research.server");
          const { data: owners } = await supabaseAdmin.from("review_suggestion_decisions").select("user_id").eq("action", "paper").limit(50);
          for (const userId of [...new Set((owners ?? []).map((d) => d.user_id))].slice(0, 2)) {
            await checkSuggestionResearch(supabaseAdmin, userId, now);
          }
        } catch (e) {
          console.error("[suggestion-research]", e instanceof Error ? e.message : e);
        }

        try {
          const { runDailyRiskReviews } = await import("@/lib/risk-review-daily.server");
          await runDailyRiskReviews(now);
        } catch (e) {
          console.error("[risk-review-daily]", e instanceof Error ? e.message : e);
        }

        // Category health agent: at most every 6 hours, never blocks the desks.
        try {
          const { runCategoryHealthIfDue } = await import("@/lib/category-health.server");
          await runCategoryHealthIfDue(now);
        } catch (e) {
          console.error("[category-health]", e instanceof Error ? e.message : e);
        }

        // Listener wake: five minutes before each bell scan, and never during the scan.
        // The one-minute reconcile route stays the live-trading heartbeat.
        try {
          const { listenerWakeSession } = await import("@/domain/bell-scan");
          if (listenerWakeSession(now)) {
            const { pollChiefOfStaffRelay } = await import("@/lib/chief-of-staff-relay-poll.server");
            await pollChiefOfStaffRelay({ thread: "main", origin });
          }
        } catch (e) {
          console.error("[bell-listener]", e instanceof Error ? e.message : e);
        }

        // Think Tank cycle: the ten minutes before each session bell, once per slot.
        // Research through Chief of Staff. The external advisor does not gate the bell. Never places.
        try {
          const { runThinkTankCycleIfDue } = await import("@/lib/think-tank-cycle.server");
          const cycle = await runThinkTankCycleIfDue(now);
          if (cycle.ran || cycle.errors.length) {
            const { logSystemEvent } = await import("@/lib/admin.server");
            await logSystemEvent(
              "think-tank-cycle",
              cycle.errors.length === 0 && cycle.status !== "failed",
              `${cycle.slot} ${cycle.status}`,
            );
          }
        } catch (e) {
          console.error("[think-tank-cycle]", e instanceof Error ? e.message : e);
        }

        // Current Market Conditions (NFA): the same two bell scans, public Kraken data, never places.
        try {
          const { runMarketConditions } = await import("@/lib/market-conditions.server");
          const mc = await runMarketConditions(now);
          if (mc.ran || mc.errors.length) {
            const { logSystemEvent } = await import("@/lib/admin.server");
            await logSystemEvent("market-conditions", mc.errors.length === 0, mc.errors.join("; ") || `slot ${mc.slot}`);
          }
        } catch (e) {
          console.error("[market-conditions]", e instanceof Error ? e.message : e);
        }
        // Collection Performance (public home): OpenSea floor, sales and volume
        // for the TEMP collection, at most every 10 minutes. Public market data
        // only; never touches a trade, a wallet or a holder's record.
        try {
          const { refreshCollectionMarket } = await import("@/lib/opensea.server");
          const market = await refreshCollectionMarket(supabaseAdmin, now);
          if (market.configured && !market.skipped) {
            const { logSystemEvent } = await import("@/lib/admin.server");
            await logSystemEvent("collection-market", !market.error, market.error ?? `${market.newSales ?? 0} sales, ${market.floorPoints ?? 0} floor points`);
          }
        } catch (e) {
          console.error("[collection-market]", e instanceof Error ? e.message : e);
        }

        {
          const failedRuns = results.filter((r) => (r as { error?: unknown }).error).length;
          const { logSystemEvent } = await import("@/lib/admin.server");
          await logSystemEvent("cron:run-desks", failedRuns === 0, `${results.length} runs, ${failedRuns} failed`);
        }
        return Response.json({ checked: rows?.length ?? 0, ran: results.length, promoted: trained, results });
      },

    },
  },
});
