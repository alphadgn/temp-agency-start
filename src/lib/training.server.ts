import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/integrations/supabase/types";
import type { AssignmentChangedEvent, EmploymentEvent } from "@/domain/events";
import { DESK_TITLE } from "@/domain/events";
import { foldRoster } from "@/domain/roster";
import { edgeFloorFor, tradableAssessment } from "@/domain/desk";
import { trainingStep, type PaperMarket } from "@/domain/auto-training";
import type { PriceableMarket } from "@/domain/board";

/**
 * Runs automatic training for one holder: every hired Intern takes its
 * modules, works the paper desk and, once promoted, is moved to the first desk
 * that may trade. Called when TEMPs are hired, on every desk tick while the app
 * is open, and by the schedule. Each call only appends what is due.
 */

export interface TrainingRun {
  readonly appended: number;
  readonly promoted: readonly number[];
}

/** The live board, read at most once per call however many TEMPs need it. */
export type BoardSource = () => Promise<readonly PriceableMarket[]>;

export function liveBoard(now: number): BoardSource {
  let cached: Promise<readonly PriceableMarket[]> | null = null;
  return () => {
    cached ??= import("@/lib/board.server")
      .then(({ buildBoard }) => buildBoard(now))
      .then((b) => b.priceable)
      .catch(() => []);
    return cached;
  };
}

function paperMarkets(
  board: readonly PriceableMarket[],
  tempId: number,
  events: readonly EmploymentEvent[],
): PaperMarket[] {
  const floor = edgeFloorFor(tempId, events).points;
  const out: PaperMarket[] = [];
  for (const m of board) {
    const a = tradableAssessment(m.assessment, m.costCents, m.crossEdgePoints, floor);
    if (a.modelYesCents === null || a.edgePoints === null) continue;
    out.push({
      question: m.question.text,
      venueYesCents: m.venueYesCents,
      modelYesCents: a.modelYesCents,
      outcome: a.outcome,
      edgePoints: a.edgePoints,
      edgeFloorPoints: floor,
      actionable: a.actionable,
    });
  }
  return out;
}

const eventId = () => `ev-${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}`;

export async function trainHolder(input: {
  readonly supabase: SupabaseClient<Database>;
  readonly userId: string;
  readonly now: number;
  readonly board: BoardSource;
}): Promise<TrainingRun> {
  const { supabase, userId, now } = input;
  const { data: rows, error } = await supabase
    .from("employment_events")
    .select("payload")
    .eq("user_id", userId)
    .order("at", { ascending: true });
  if (error) throw new Error(error.message);
  const events = (rows ?? []).map((r) => r.payload as unknown as EmploymentEvent);

  const appended: EmploymentEvent[] = [];
  const promoted: number[] = [];

  for (const { tempId } of foldRoster(events)) {
    const record = [...events, ...appended];
    // A first pass without the board: most ticks only finish a module, or nothing.
    let step = trainingStep(tempId, record, now, null, eventId);
    if (step.wantsMarkets) {
      const board = await input.board();
      step = trainingStep(tempId, record, now, paperMarkets(board, tempId, record), eventId);
    }
    appended.push(...step.events);
    if (step.promotedTo) promoted.push(tempId);
  }

  // Promoted: move the posting from a desk that places nothing to Research
  // Desk II, the first desk that may trade. A posting the holder put on a
  // higher desk is left alone.
  if (promoted.length > 0) {
    const { data: postings } = await supabase
      .from("assignments")
      .select("id,temp_id,job,venue,mode")
      .eq("user_id", userId)
      .eq("active", true)
      .in("temp_id", promoted);
    for (const p of postings ?? []) {
      if (p.job !== "research" && p.job !== "training") continue;
      const { error: moveError } = await supabase
        .from("assignments")
        .update({ job: "research_ii" })
        .eq("id", p.id);
      if (moveError) continue;
      const moved: AssignmentChangedEvent = {
        id: eventId(),
        at: now,
        tempId: p.temp_id,
        type: "assignment_changed",
        assignmentId: p.id,
        desk: "research_ii",
        venue: p.venue,
        mode: "live",
        active: true,
        note: `training complete: moved to ${DESK_TITLE.research_ii}, the first desk that may trade`,
      };
      appended.push(moved);
    }
  }

  if (appended.length > 0) {
    const { error: insertError } = await supabase.from("employment_events").insert(
      appended.map((e) => ({
        user_id: userId,
        temp_id: e.tempId,
        at: new Date(e.at).toISOString(),
        type: e.type,
        payload: e as unknown as never,
      })),
    );
    if (insertError) throw new Error(insertError.message);
  }

  return { appended: appended.length, promoted };
}
