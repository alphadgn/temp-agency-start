import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { AssignmentChangedEvent, Desk, EmploymentEvent, HiredEvent } from "@/domain/events";
import { DESK_TITLE } from "@/domain/events";
import { foldCareer } from "@/domain/career";
import { deskGateReason, rankReaches } from "@/domain/desks";
import { styleRulesProblem, type StyleRules } from "@/domain/style-rules";

/**
 * Hiring and posting. Hiring a TEMP writes a `hired` event; putting it on a
 * desk, moving it or standing it down writes an `assignment_changed` event.
 * The row in `assignments` is the current posting; the record is the history,
 * and the record is never edited.
 */

const DESKS = ["research", "research_ii", "copilot", "floor", "training"] as const;

export interface AssignmentRow {
  readonly id: string;
  readonly tempId: number;
  readonly desk: Desk;
  readonly venue: string;
  readonly mode: "live";
  readonly active: boolean;
  readonly createdAt: string;
}

function rowOf(r: {
  id: string;
  temp_id: number;
  job: string;
  venue: string;
  mode: string;
  active: boolean;
  created_at: string;
}): AssignmentRow {
  return {
    id: r.id,
    tempId: r.temp_id,
    desk: (DESKS as readonly string[]).includes(r.job) ? (r.job as Desk) : "research",
    venue: r.venue,
    mode: "live" as const,
    active: r.active,
    createdAt: r.created_at,
  };
}

export const listAssignments = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AssignmentRow[]> => {
    const { data, error } = await context.supabase
      .from("assignments")
      .select("id,temp_id,job,venue,mode,active,created_at")
      .eq("user_id", context.userId)
      .order("temp_id", { ascending: true });
    if (error) throw new Error(error.message);
    return (data ?? []).map(rowOf);
  });

const eventId = () => `ev_${crypto.randomUUID()}`;

async function loadEvents(
  supabase: { from: (t: string) => any },
): Promise<EmploymentEvent[]> {
  const { fetchAllPages } = await import("@/lib/paged");
  const data = await fetchAllPages<{ payload: unknown }>((from, to) =>
    supabase
      .from("employment_events")
      .select("payload")
      .order("at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to),
  );
  return data.map((r) => r.payload as EmploymentEvent);
}

/**
 * Hire the TEMPs the holder actually holds, and post them. Ownership is
 * re-read from the contract here: the client's list is not trusted.
 */
export const hireTemps = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        tempIds: z.array(z.number().int().min(1).max(2222)).min(1).max(2222),
        desk: z.enum(DESKS),
        mode: z.literal("live").default("live"),
        venue: z.enum(["polymarket", "kraken", "robinhood", "both"]).default("both"),
        styleRules: z.record(z.string(), z.unknown()).nullable().optional(),
      })
      .parse(data),
  )
  .handler(async ({ data, context }): Promise<{ hired: number; posted: number; skipped: string[] }> => {
    const { supabase, userId } = context;
    let styleRules: StyleRules | null = null;
    if (data.styleRules) {
      styleRules = data.styleRules as unknown as StyleRules;
      const { data: prof } = await supabase.from("profiles").select("trading_country").eq("id", userId).maybeSingle();
      const issue = styleRulesProblem(styleRules, prof?.trading_country ?? null);
      if (issue) throw new Error(issue);
    }
    // Reads run as the holder; writes go through server code only.
    const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");

    const { data: wallets } = await supabase
      .from("wallet_links")
      .select("address")
      .eq("user_id", userId);
    const addresses = (wallets ?? []).map((w) => w.address.toLowerCase());
    if (addresses.length === 0) {
      throw new Error("No verified wallet is on this account, so ownership cannot be read.");
    }

    const { ownersOf } = await import("@/lib/chain.server");
    // Hiring is the moment ownership must be true, so this reads ownerOf on
    // the contract now, for exactly the TEMPs being hired.
    const map = { owners: await ownersOf(data.tempIds) };

    const events = await loadEvents(supabase);
    const alreadyHired = new Set(events.filter((e) => e.type === "hired").map((e) => e.tempId));

    const { data: existing } = await supabase
      .from("assignments")
      .select("id,temp_id,job,mode,active")
      .eq("user_id", userId)
      .eq("active", true);
    const activeByTemp = new Map(
      (existing ?? []).map((r) => [r.temp_id as number, r as { id: string; job: string; mode: string }]),
    );

    const skipped: string[] = [];
    const inserts: { user_id: string; payload: EmploymentEvent; temp_id: number; at: string; type: string }[] = [];
    const asRow = (i: (typeof inserts)[number]) => ({ ...i, payload: i.payload as unknown as never });
    let hired = 0;
    let posted = 0;
    const now = Date.now();

    for (const tempId of data.tempIds) {
      const owner = map.owners.get(tempId) ?? null;
      if (!owner || !addresses.includes(owner)) {
        skipped.push(`TEMP ${tempId} is not held by a wallet you have verified.`);
        continue;
      }

      if (!alreadyHired.has(tempId)) {
        const hiredEvent: HiredEvent = {
          id: eventId(),
          at: now,
          tempId,
          type: "hired",
          startingRank: "intern",
          note: `hired from ${owner} on Robinhood Chain: ownership read with ‘ownerOf’`,
        };
        inserts.push({
          user_id: userId,
          temp_id: tempId,
          at: new Date(now).toISOString(),
          type: "hired",
          payload: hiredEvent,
        });
        alreadyHired.add(tempId);
        hired++;
      }

      // The desk is rank-gated. A TEMP that cannot reach it is posted to the
      // highest desk it can reach, and the reason is returned.
      const career = foldCareer(tempId, [
        ...events,
        ...inserts.filter((i) => i.temp_id === tempId).map((i) => i.payload),
      ]);
      let desk: Desk = data.desk;
      if (!rankReaches(career.rank, desk)) {
        skipped.push(
          `TEMP ${tempId}: ${deskGateReason(career.rank, desk) ?? `it cannot work ${DESK_TITLE[desk]} yet`}: posted to Research instead.`,
        );
        desk = "research";
      }

      const current = activeByTemp.get(tempId);
      if (current && current.job === desk && current.mode === data.mode) {
        if (styleRules) await db.from("assignments").update({ style_rules: styleRules as never }).eq("id", current.id);
        continue;
      }

      if (current) {
        await db.from("assignments").update({ active: false }).eq("id", current.id);
      }
      const { data: row, error: insertError } = await db
        .from("assignments")
        .insert({
          user_id: userId,
          temp_id: tempId,
          job: desk,
          venue: data.venue,
          mode: data.mode,
          active: true,
          style_rules: (styleRules ?? null) as never,
        })
        .select("id")
        .single();
      if (insertError) throw new Error(insertError.message);

      const changed: AssignmentChangedEvent = {
        id: eventId(),
        at: now,
        tempId,
        type: "assignment_changed",
        assignmentId: row.id,
        desk,
        venue: data.venue,
        mode: data.mode,
        active: true,
        note: `posted to ${DESK_TITLE[desk]} on ${
          data.venue === "both"
            ? "the prediction market, Kraken and Robinhood (spot buys where cheapest after fees)"
            : data.venue === "kraken"
              ? "Kraken"
              : data.venue === "robinhood"
                ? "Robinhood"
                : "the prediction market"
        }, ${data.mode} book`,
      };
      inserts.push({
        user_id: userId,
        temp_id: tempId,
        at: new Date(now).toISOString(),
        type: "assignment_changed",
        payload: changed,
      });
      posted++;
    }

    if (inserts.length > 0) {
      const { error } = await db.from("employment_events").insert(inserts.map(asRow));
      if (error) throw new Error(error.message);
    }

    // Posting a TEMP puts it to work. The holder presses nothing after this:
    // the schedule is on and it runs every 15 minutes.
    if (posted > 0) {
      await db.from("automation_settings").upsert(
        {
          user_id: userId,
          enabled: true,
          interval_minutes: 15,
          mode: data.mode,
          venue: data.venue,
        } as never,
        { onConflict: "user_id" },
      );
    }

    // Training starts the moment a TEMP is hired: enrolment and the first
    // paper decisions are written now, not at the next tick.
    if (hired > 0) {
      try {
        const { trainHolder, liveBoard } = await import("@/lib/training.server");
        await trainHolder({ supabase: db, userId, now: Date.now(), board: liveBoard(Date.now()) });
      } catch (e) {
        skipped.push(
          `Training will start on the next tick: ${e instanceof Error ? e.message : "it could not start now"}.`,
        );
      }
    }

    return { hired, posted, skipped };
  });

export const standDown = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({ assignmentId: z.string().uuid() }).parse(data),
  )
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    const { data: row } = await context.supabase
      .from("assignments")
      .select("id,temp_id,job,mode")
      .eq("id", data.assignmentId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (!row) throw new Error("That posting is not on this account.");

    await (await import("@/integrations/supabase/client.server")).supabaseAdmin.from("assignments").update({ active: false }).eq("id", row.id);
    const now = Date.now();
    const event: AssignmentChangedEvent = {
      id: eventId(),
      at: now,
      tempId: row.temp_id,
      type: "assignment_changed",
      assignmentId: row.id,
      desk: (DESKS as readonly string[]).includes(row.job) ? (row.job as Desk) : "research",
      venue: "polymarket",
      mode: "live" as const,
      active: false,
      note: "stood down by the holder",
    };
    const { error } = await (await import("@/integrations/supabase/client.server")).supabaseAdmin.from("employment_events").insert({
      user_id: context.userId,
      temp_id: row.temp_id,
      at: new Date(now).toISOString(),
      type: "assignment_changed",
      payload: event as unknown as never,
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });
