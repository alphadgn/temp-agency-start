import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const getMyNotificationEmail = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin.from("profiles").select("approval_email").eq("id", context.userId).maybeSingle();
    return data?.approval_email ?? null;
  });

export const sendMyTestEmail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: profile } = await supabaseAdmin.from("profiles").select("approval_email").eq("id", context.userId).maybeSingle();
    if (!profile?.approval_email) throw new Error("Add a notification email before sending a test.");
    const { data: allowed, error } = await supabaseAdmin.rpc("claim_help_desk_message", { p_identity_hash: `mail-test:${context.userId}`, p_limit: 3 });
    if (error) throw new Error("The test email limit could not be checked.");
    if (!allowed) throw new Error("Three test emails per hour is the limit. Try again later.");
    const { sendMail } = await import("@/lib/mail.server");
    return { id: await sendMail({ to: profile.approval_email, kind: "test", subject: "TEMP Agency test email", text: "This is a test email from TEMP Agency.", html: "<p>This is a test email from TEMP Agency.</p>" }) };
  });