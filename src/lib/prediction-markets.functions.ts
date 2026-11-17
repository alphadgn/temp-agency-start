import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";

/**
 * The holder's opt-in to prediction-market betting. Off by default. While off,
 * Kalshi / prediction-market research agents and Playbook entries are greyed
 * out and never trade, not even on paper; their budgets stay reserved. Only
 * the holder can change it, for their own account, through this server path.
 */

export const readPredictionMarkets = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
    const { data } = await db.from("profiles").select("prediction_markets_on,prediction_markets_changed_at").eq("id", context.userId).maybeSingle();
    return { on: data?.prediction_markets_on === true, changedAt: data?.prediction_markets_changed_at ?? null };
  });

export const setPredictionMarkets = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .inputValidator((d: unknown) => z.object({ on: z.boolean() }).parse(d))
  .handler(async ({ context, data }) => {
    const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
    const at = new Date().toISOString();
    const { data: before } = await db.from("profiles").select("prediction_markets_on").eq("id", context.userId).maybeSingle();
    if (!before) return { ok: false as const, reason: "Your profile could not be read. Nothing changed." };
    if ((before.prediction_markets_on === true) === data.on) return { ok: true as const, on: data.on, changed: false };
    const { error } = await db.from("profiles").update({ prediction_markets_on: data.on, prediction_markets_changed_at: at }).eq("id", context.userId);
    if (error) return { ok: false as const, reason: "Not saved. Nothing changed; try again." };
    // Log the pause/resume of each prediction-market research agent on the holder's own tournament log.
    const { data: agents } = await db.from("paper_tournament_candidates").select("id,name").eq("user_id", context.userId).eq("category", "prediction").eq("status", "running");
    for (const a of agents ?? []) {
      await db.from("paper_tournament_log").insert({
        user_id: context.userId,
        kind: data.on ? "resumed" : "paused",
        candidate_id: a.id,
        detail: data.on
          ? `${a.name} started: the holder turned on prediction-market betting`
          : `${a.name} paused: the holder turned off prediction-market betting. Its budget stays reserved for it`,
      });
    }
    return { ok: true as const, on: data.on, changed: true };
  });
