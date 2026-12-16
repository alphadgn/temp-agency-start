import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { AiModelStatus } from "@/lib/ai-model.server";

async function requireAdmin(context: { supabase: unknown; userId: string }) {
  const { requireAdminRole } = await import("@/lib/admin.server");
  await requireAdminRole(context.supabase as never, context.userId);
}

/** Admin console: which GPT model is in use and what the last catalogue check found. */
export const readAiModelStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AiModelStatus> => {
    await requireAdmin(context);
    const { aiModelStatus } = await import("@/lib/ai-model.server");
    return aiModelStatus();
  });

/** Admin console: read the catalogue now instead of waiting for the daily check. */
export const checkAiModelNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(
    async ({ context }): Promise<{ ok: boolean; error: string | null; status: AiModelStatus }> => {
      await requireAdmin(context);
      const { runModelCheck, aiModelStatus } = await import("@/lib/ai-model.server");
      const { audit } = await import("@/lib/admin.server");
      const result = await runModelCheck();
      await audit(
        context.userId,
        "ai_model_check",
        null,
        result.ok ? `active ${result.check.active}` : result.error,
      );
      return {
        ok: result.ok,
        error: result.ok ? null : result.error,
        status: await aiModelStatus(),
      };
    },
  );
