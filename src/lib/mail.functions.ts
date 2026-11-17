import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";

export const getMyNotificationEmail = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin.from("profiles").select("approval_email").eq("id", context.userId).maybeSingle();
    return data?.approval_email ?? null;
  });

export const sendMyTestEmail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: profile } = await supabaseAdmin.from("profiles").select("approval_email").eq("id", context.userId).maybeSingle();
    if (!profile?.approval_email) throw new Error("Add a notification email before sending a test.");
    const { sendMail, claimTestEmail } = await import("@/lib/mail.server");
    await claimTestEmail(context.userId);
    return { id: await sendMail({ to: profile.approval_email, kind: "test", subject: "TEMP Agency test email", text: "This is a test email from TEMP Agency.", html: "<p>This is a test email from TEMP Agency.</p>" }) };
  });