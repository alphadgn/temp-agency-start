import { createFileRoute } from "@tanstack/react-router";

/**
 * Per-minute schedule: reads every open live Kraken and Robinhood order and
 * records any fill the venue reports, so fills appear without anyone pressing
 * a button. Public by placement; the shared secret is checked first.
 */
export const Route = createFileRoute("/api/public/cron/reconcile-orders")({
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

        // Price store first, so the exits below decide on fresh closed candles.
        // Public data only; a failure here never stops reconciliation.
        let candleNote = "candles: skipped";
        try {
          const { syncCandles, extendCandlesFromTrades, pruneCandles } = await import("@/lib/candles.server");
          const now = Date.now();
          const synced = await syncCandles(now);
          const extended = await extendCandlesFromTrades(2);
          if (Math.floor(now / 60_000) % 60 === 7) await pruneCandles(now);
          candleNote = `candles: ${synced.written} synced, ${extended.candles} built from trades${synced.failed.length > 0 ? `, failed ${synced.failed.join("; ")}` : ""}`;
          // Backtest history (Coinbase hourly since Oct 2024, own keys, never read by live indicators).
          const { extendBacktestHistory } = await import("@/lib/backtests.server");
          const bt = await extendBacktestHistory(2, now);
          candleNote += `, backtest history +${bt.written}${bt.done ? "" : " (still filling)"}`;
        } catch (e) {
          candleNote = `candles: failed (${e instanceof Error ? e.message.slice(0, 120) : "error"})`;
        }

        const { data: open } = await supabaseAdmin
          .from("proposals")
          .select("user_id")
          .eq("mode", "live")
          .in("venue", ["kraken", "robinhood"])
          .in("state", ["placed", "resting"])
          .limit(5000);
        const { holdersWithPositions, managePositionsFor } = await import("@/lib/positions.server");
        const positionHolders = await holdersWithPositions();
        const users = [...new Set([...(open ?? []).map((r) => r.user_id), ...positionHolders])];
        const { reconcileVenueOrdersFor } = await import("@/lib/reconcile-venues.server");
        let checked = 0;
        let filled = 0;
        let failed = 0;
        let exits = 0;
        for (const u of users) {
          try {
            const r = await reconcileVenueOrdersFor(u);
            checked += r.checked;
            filled += r.filled;
          } catch {
            failed += 1;
          }
          // Exits run whatever the trading state: the kill switch blocks entries only.
          try {
            const m = await managePositionsFor(u);
            exits += m.exits;
          } catch {
            failed += 1;
          }
        }
        {
          const { logSystemEvent } = await import("@/lib/admin.server");
          await logSystemEvent("cron:reconcile-orders", failed === 0, `${users.length} holders, ${checked} checked, ${filled} filled, ${exits} exits, ${failed} failed; ${candleNote}`.slice(0, 500));
        }
        return Response.json({ holders: users.length, checked, filled, exits, failed, candles: candleNote });
      },
    },
  },
});
