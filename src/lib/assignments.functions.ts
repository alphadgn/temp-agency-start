import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { AssignmentChangedEvent, Desk, EmploymentEvent, HiredEvent } from "@/domain/events";
import { DESK_TITLE } from "@/domain/events";
import { foldCareer } from "@/domain/career";
import { defaultHireDesk, deskGateReason, rankReaches } from "@/domain/desks";
import { availableHireIds } from "@/domain/hire-eligibility";
import { padTokenId } from "@/domain/token";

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

async function loadEventsForTemps(
  supabase: { from: (t: string) => any },
  userId: string,
  tempIds: readonly number[],
): Promise<EmploymentEvent[]> {
  const { fetchAllPages } = await import("@/lib/paged");
  const data = await fetchAllPages<{ payload: unknown }>((from, to) =>
    supabase
      .from("employment_events")
      .select("payload")
      .eq("user_id", userId)
      .in("temp_id", [...tempIds])
      .order("at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to),
  );
  return data.map((r) => r.payload as EmploymentEvent);
}

/**
 * Hire the TEMPs the holder actually holds, and post them. Ownership is
 * re-read from the contract here: the client's list is not trusted.
 * Runs as one batch and leaves training to the background schedule/tick so
 * hiring finishes quickly.
 */
export const hireTemps = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        tempIds: z.array(z.number().int().min(1).max(2222)).min(1).max(2222),
        desk: z.enum(DESKS).optional(),
        mode: z.literal("live").default("live"),
        venue: z.enum(["polymarket", "kraken", "robinhood", "both"]).optional(),
      })
      .parse(data),
  )
  .handler(async ({ data, context }): Promise<{ hired: number; posted: number; skipped: string[] }> => {
    const { supabase, userId } = context;
    const { requireHolder } = await import("@/lib/holder-policy.server");
    await requireHolder(userId);
    // Reads run as the holder; writes go through server code only.
    const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
    const uniqueTempIds = [...new Set(data.tempIds)];

    const [walletResult, assignmentResult, { data: autoRow }, events] = await Promise.all([
      supabase.from("wallet_links").select("address").eq("user_id", userId),
      supabase
        .from("assignments")
        .select("id,temp_id,job,venue,mode,active")
        .eq("user_id", userId)
        .eq("active", true)
        .in("temp_id", uniqueTempIds),
      db.from("automation_settings").select("venue").eq("user_id", userId).maybeSingle(),
      loadEventsForTemps(supabase, userId, uniqueTempIds),
    ]);
    if (walletResult.error) throw new Error(walletResult.error.message);
    if (assignmentResult.error) throw new Error("Employment could not be checked. Nothing was hired.");
    const wallets = walletResult.data;
    const existing = assignmentResult.data;
    const addresses = (wallets ?? []).map((w) => w.address.toLowerCase());
    if (addresses.length === 0) {
      throw new Error("No verified wallet is on this account, so ownership cannot be read.");
    }

    const accountVenue: "polymarket" | "kraken" | "robinhood" | "both" =
      data.venue ??
      (autoRow?.venue === "polymarket" || autoRow?.venue === "kraken" || autoRow?.venue === "robinhood"
        ? autoRow.venue
        : "both");

    const { ownersOf } = await import("@/lib/chain.server");
    // Hiring is the moment ownership must be true, so this reads ownerOf on
    // the contract now, for exactly the TEMPs being hired.
    const map = { owners: await ownersOf(uniqueTempIds) };

    const alreadyHired = new Set(events.filter((e) => e.type === "hired").map((e) => e.tempId));

    const activeByTemp = new Map(
      (existing ?? []).map((r) => [
        r.temp_id as number,
        r as { id: string; job: string; venue: string; mode: string },
      ]),
    );

    const skipped: string[] = [];
    for (const [tempId, current] of activeByTemp) {
      const desk = (DESKS as readonly string[]).includes(current.job) ? DESK_TITLE[current.job as Desk] : "an active desk";
      skipped.push(`TEMP ${padTokenId(tempId)} is already employed on ${desk} and cannot be hired while employed.`);
    }
    const inserts: { user_id: string; payload: EmploymentEvent; temp_id: number; at: string; type: string }[] = [];
    const newAssignments: {
      user_id: string;
      temp_id: number;
      job: Desk;
      venue: string;
      mode: "live";
      active: boolean;
    }[] = [];
    const asRow = (i: (typeof inserts)[number]) => ({ ...i, payload: i.payload as unknown as never });
    let hired = 0;
    let posted = 0;
    const now = Date.now();

    for (const tempId of availableHireIds(uniqueTempIds, activeByTemp)) {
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
      let desk: Desk = data.desk ?? defaultHireDesk(career.rank);
      if (data.desk && !rankReaches(career.rank, desk)) {
        skipped.push(
          `TEMP ${tempId}: ${deskGateReason(career.rank, desk) ?? `it cannot work ${DESK_TITLE[desk]} yet`}: posted to Research instead.`,
        );
        desk = "research";
      }

      newAssignments.push({
        user_id: userId,
        temp_id: tempId,
        job: desk,
        venue: accountVenue,
        mode: data.mode,
        active: true,
      });
    }

    if (newAssignments.length > 0) {
      const { data: rows, error: insertError } = await db
        .from("assignments")
        .insert(newAssignments)
        .select("id,temp_id,job,venue,mode");
      if (insertError) throw new Error(insertError.message);
      for (const row of rows ?? []) {
        const desk = (DESKS as readonly string[]).includes(row.job) ? (row.job as Desk) : "training";
        const changed: AssignmentChangedEvent = {
          id: eventId(),
          at: now,
          tempId: row.temp_id,
          type: "assignment_changed",
          assignmentId: row.id,
          desk,
          venue: row.venue,
          mode: data.mode,
          active: true,
          note: `posted to ${DESK_TITLE[desk]} (account settings control market)`,
        };
        inserts.push({
          user_id: userId,
          temp_id: row.temp_id,
          at: new Date(now).toISOString(),
          type: "assignment_changed",
          payload: changed,
        });
        posted++;
      }
    }

    if (inserts.length > 0) {
      const { error } = await db.from("employment_events").insert(inserts.map(asRow));
      if (error) throw new Error(error.message);
    }

    // Ensure an account automation row exists without overwriting an existing market choice.
    if (posted > 0 && (!autoRow || data.venue)) {
      await db.from("automation_settings").upsert(
        {
          user_id: userId,
          enabled: true,
          interval_minutes: 15,
          mode: data.mode,
          venue: accountVenue,
        } as never,
        { onConflict: "user_id" },
      );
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

/** Trigger one automatic training pass for the signed-in holder's hired TEMPs. */
export const runTrainingStepNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ appended: number; promoted: readonly number[] }> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { trainHolder, liveBoard } = await import("@/lib/training.server");
    const now = Date.now();
    return trainHolder({
      supabase: supabaseAdmin,
      userId: context.userId,
      now,
      board: liveBoard(now),
    });
  });
