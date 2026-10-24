import { createServerFn } from "@tanstack/react-start";

/**
 * Site-wide display settings everyone sees, signed in or not. The tables are
 * server-only; these return just the fields the page shows, nothing else.
 */

export interface KillSwitchBannerData {
  readonly active: boolean;
  readonly reason: string;
}

/** The app-wide live pause banner: whether it is on and its public reason. */
export const readKillSwitchBanner = createServerFn({ method: "GET" }).handler(async (): Promise<KillSwitchBannerData | null> => {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin.from("app_controls").select("active,reason").eq("key", "live_kill_switch").maybeSingle();
  if (error || !data) return null;
  return { active: data.active === true, reason: String(data.reason ?? "").slice(0, 300) };
});

export interface ArtworkSettings {
  readonly enabled: boolean;
  readonly visibility: number;
  readonly size: number;
}

/** The page artwork settings (on/off, strength, size). Changing them stays admin-only. */
export const readArtworkSettings = createServerFn({ method: "GET" }).handler(async (): Promise<ArtworkSettings | null> => {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin.from("artwork_settings").select("enabled,visibility,size").eq("key", "page").maybeSingle();
  if (error || !data) return null;
  return { enabled: data.enabled, visibility: data.visibility, size: data.size };
});
