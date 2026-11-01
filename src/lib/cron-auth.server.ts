/**
 * Shared-secret check for scheduled callers under /api/public/cron. Two
 * accepted callers: the platform's own cron secret, and the schedule's token,
 * which lives only in the database. Constant-time comparison.
 */
export async function cronAllowed(request: Request): Promise<boolean> {
  const given = request.headers.get("x-cron-secret");
  if (!given) return false;
  const { timingSafeEqual } = await import("node:crypto");
  const same = (a: string, b: string) => {
    const x = Buffer.from(a);
    const y = Buffer.from(b);
    return x.length === y.length && timingSafeEqual(x, y);
  };
  const platform = process.env["LOVABLE_CRON_SECRET"] ?? null;
  if (platform !== null && same(given, platform)) return true;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin.from("service_config").select("value").eq("key", "cron_token").maybeSingle();
  return data?.value !== undefined && same(given, data.value);
}
