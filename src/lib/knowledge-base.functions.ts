import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * SUPER ADMIN knowledge base. The role is checked here, then the service
 * role reads and writes. There is no holder path and no public path.
 */

const sourceSchema = z.object({
  title: z.string().max(200),
  url: z.string().max(500),
  dated: z
    .string()
    .max(10)
    .refine((value) => value === "" || /^\d{4}-\d{2}-\d{2}$/.test(value), "Use YYYY-MM-DD."),
});

const writeSchema = z.object({
  id: z.string().uuid(),
  terminology: z.string().max(4000),
  mechanics: z.string().max(4000),
  setupsThatWork: z.string().max(4000),
  failurePatterns: z.string().max(4000),
  sources: z.array(sourceSchema).max(20),
});

async function requireSuperAdmin(context: { supabase: unknown; userId: string }): Promise<void> {
  const { staffRoleOf } = await import("@/lib/admin.server");
  const { canUseControls } = await import("@/domain/admin");
  const role = await staffRoleOf(context.supabase as never, context.userId);
  if (!canUseControls(role)) throw new Error("Not found");
}

export const adminKnowledgeBase = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireSuperAdmin(context);
    const { audit } = await import("@/lib/admin.server");
    const { listStrategyKnowledge, listDueStrategyKnowledge } =
      await import("@/lib/knowledge-base.server");
    const [rows, due] = await Promise.all([listStrategyKnowledge(), listDueStrategyKnowledge()]);
    await audit(context.userId, "knowledge_base_read", null, null);
    return { rows, due: due.length };
  });

export const adminWriteKnowledge = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => writeSchema.parse(input))
  .handler(async ({ data, context }) => {
    await requireSuperAdmin(context);
    const { audit } = await import("@/lib/admin.server");
    const { writeStrategyKnowledge } = await import("@/lib/knowledge-base.server");
    const result = await writeStrategyKnowledge(data);
    await audit(context.userId, "knowledge_base_write", data.id, null);
    return result;
  });
