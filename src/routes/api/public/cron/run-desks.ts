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
        const { runDeskFor } = await import("@/lib/desk-run.server");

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

        const due = (rows ?? []).filter((r) => {
          const last = r.last_run_at ? Date.parse(r.last_run_at) : 0;
          return now - last >= (r.interval_minutes ?? 15) * 60_000;
        });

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
        for (const row of due) {
          // Claim the row before doing any work: two overlapping schedule ticks
          // would otherwise both run the same holder's desk and propose twice.
          // The claim only lands if last_run_at is still what we read.
          const claimedAt = new Date().toISOString();
          const claim = supabaseAdmin
            .from("automation_settings")
            .update({ last_run_at: claimedAt })
            .eq("user_id", row.user_id);
          const { data: claimed } = await (row.last_run_at === null
            ? claim.is("last_run_at", null)
            : claim.eq("last_run_at", row.last_run_at)
          ).select("user_id");
          if (!claimed || claimed.length === 0) {
            results.push({ userId: row.user_id, skipped: "another run already claimed this holder" });
            continue;
          }

          try {
            const outcome = await runDeskFor({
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

        // Current Market Conditions (NFA): once per 4-hour slot, public Kraken data, never places.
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
