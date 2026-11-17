import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";
import { ACCENT_VENUES, isAccentVenue, type AccentVenue } from "@/domain/accent";

/** The holder's saved accent venue, or null (the original lime accent). */
export const readAccent = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .handler(async ({ context }): Promise<{ venue: AccentVenue | null }> => {
    const { data } = await context.supabase.from("profiles").select("accent_venue").eq("id", context.userId).maybeSingle();
    const v = (data as { accent_venue?: unknown } | null)?.accent_venue;
    return { venue: isAccentVenue(v) ? v : null };
  });

/** Saved per holder; written only by the server for the caller's own row. */
export const saveAccent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .inputValidator((d: unknown) => z.object({ venue: z.enum(ACCENT_VENUES as unknown as [AccentVenue, ...AccentVenue[]]) }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("profiles").update({ accent_venue: data.venue }).eq("id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });
