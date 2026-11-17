import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";

export const readTutorialProgress = createServerFn({ method: "GET" }).middleware([requireSupabaseAuth, requireHolderAuth]).handler(async ({ context }) => {
  const { data, error } = await context.supabase.from("holder_tutorial_progress").select("mode,step,dismissed_at").eq("user_id", context.userId).maybeSingle();
  if (error) throw new Error("Your tutorial progress could not be read.");
  return data;
});
export const saveTutorialProgress = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth, requireHolderAuth])
  .inputValidator((d: unknown) => z.object({ mode: z.enum(["paper", "live"]), step: z.number().int().min(0).max(5), dismissed: z.boolean() }).parse(d))
  .handler(async ({ context, data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("holder_tutorial_progress").upsert({ user_id: context.userId, mode: data.mode, step: data.step, dismissed_at: data.dismissed ? new Date().toISOString() : null, updated_at: new Date().toISOString() });
    if (error) throw new Error("Your tutorial progress could not be saved.");
  });