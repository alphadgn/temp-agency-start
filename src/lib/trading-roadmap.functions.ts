import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { roadmapItem } from "@/domain/trading-roadmap";

export interface RoadmapRow {
  readonly key: string;
  readonly done: boolean;
  readonly updatedAt: string;
}

/** The signed-in holder's own ticks, read as that holder (row-level security applies). */
export const readRoadmapProgress = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<RoadmapRow[]> => {
    const { data, error } = await context.supabase
      .from("roadmap_progress")
      .select("item_key,done,updated_at")
      .eq("user_id", context.userId);
    if (error) throw new Error("Your roadmap progress could not be read.");
    return (data ?? []).map((r) => ({ key: r.item_key, done: r.done, updatedAt: r.updated_at }));
  });

/**
 * One tick per call, so two open sessions never overwrite each other's items.
 * The owner is the session's user, never a value from the browser. A tick is
 * a personal note only: it grants nothing and changes no trading setting.
 */
export const setRoadmapItem = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ key: z.string().max(60), done: z.boolean() }).parse(d))
  .handler(async ({ context, data }): Promise<RoadmapRow> => {
    const found = roadmapItem(data.key);
    if (!found) throw new Error("That checklist item does not exist.");
    if (data.done && found.locked)
      throw new Error("This item cannot be ticked until the application can verify it.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const updatedAt = new Date().toISOString();
    const { error } = await supabaseAdmin.from("roadmap_progress").upsert({
      user_id: context.userId,
      item_key: data.key,
      done: data.done,
      updated_at: updatedAt,
    });
    if (error) throw new Error("Your roadmap progress could not be saved.");
    return { key: data.key, done: data.done, updatedAt };
  });
