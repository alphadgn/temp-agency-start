import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";
import type { EmploymentEvent } from "@/domain/events";

const DESKS = ["research", "research_ii", "copilot", "floor", "training"] as const;
import { JOBS } from "@/domain/jobs";

/**
 * The only events a holder may add from the browser: punching in and out, and
 * giving a catalogue job. Everything else (decisions, fills, results,
 * promotions) is written by server code only, so the record cannot be forged
 * with the browser key. The server stamps the id, time and job terms.
 */
const input = z.discriminatedUnion("type", [
  z.object({ type: z.literal("clock_in"), tempId: z.number().int().min(1).max(2222), desk: z.enum(DESKS) }),
  z.object({ type: z.literal("clock_out"), tempId: z.number().int().min(1).max(2222), desk: z.enum(DESKS) }),
  z.object({ type: z.literal("assignment_given"), tempId: z.number().int().min(1).max(2222), jobId: z.string().max(40) }),
]);

export const appendHolderEvent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .inputValidator((d: unknown) => input.parse(d))
  .handler(async ({ data, context }): Promise<EmploymentEvent> => {
    // The TEMP must be on this holder's record already.
    const { data: hired } = await context.supabase
      .from("employment_events")
      .select("id")
      .eq("user_id", context.userId)
      .eq("temp_id", data.tempId)
      .eq("type", "hired")
      .limit(1);
    if (!hired || hired.length === 0) throw new Error("That TEMP is not on your record.");

    const at = Date.now();
    const id = `ev-${at.toString(36)}-${crypto.randomUUID().slice(0, 8)}`;
    let event: EmploymentEvent;
    if (data.type === "assignment_given") {
      const job = JOBS.find((j) => j.jobId === data.jobId);
      if (!job) throw new Error("That job is not on the board.");
      event = {
        id,
        at,
        tempId: data.tempId,
        type: "assignment_given",
        assignmentId: `A-${data.tempId}-${at}`,
        jobId: job.jobId,
        desk: job.desk,
        title: job.title,
        decisionsRequired: job.decisionsRequired,
        mandateDrawdownBps: job.mandateDrawdownBps,
        mandateTurnoverTurns: job.mandateTurnoverTurns,
        xpOnSeal: job.xpOnSeal,
        xpSkill: job.xpSkill,
      };
    } else {
      event = {
        id,
        at,
        tempId: data.tempId,
        type: data.type,
        desk: data.desk,
        shiftId: data.type === "clock_in" ? `S-${data.tempId}-${at}` : `S-${data.tempId}-open`,
      } as EmploymentEvent;
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("employment_events").insert({
      user_id: context.userId,
      temp_id: event.tempId,
      at: new Date(at).toISOString(),
      type: event.type,
      payload: JSON.parse(JSON.stringify(event)),
    });
    if (error) throw new Error("The record could not be written.");
    return event;
  });
