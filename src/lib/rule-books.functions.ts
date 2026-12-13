import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Rule Books. Super admin only. The role is checked here before any text
 * is returned. Holders, support and admin get the same "Not found" as a
 * missing page. Nothing here places a trade.
 */
export const adminRuleBooks = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { staffRoleOf } = await import("@/lib/admin.server");
    const { canReadRuleBooks } = await import("@/domain/admin");
    const role = await staffRoleOf(context.supabase as never, context.userId);
    if (!canReadRuleBooks(role)) throw new Error("Not found");
    const {
      RESEARCHER_GROUPS,
      RESEARCHER_INDICATORS,
      RESEARCHER_STANDARD_ID,
      RESEARCHER_VERIFIED_ON,
      RULE_BOOK_SLOTS,
      researcherPrompt,
    } = await import("@/domain/researcher-standard");
    const { ruleBookBody } = await import("@/domain/rule-book-copy");
    const researcherBody = researcherPrompt();
    return {
      standardId: RESEARCHER_STANDARD_ID,
      verifiedOn: RESEARCHER_VERIFIED_ON,
      books: RULE_BOOK_SLOTS.map((slot) => ({
        id: slot.id,
        title: slot.title,
        written: slot.written,
        body: ruleBookBody(slot.id, researcherBody),
      })),
      indicators: RESEARCHER_INDICATORS.map((item) => ({
        id: item.id,
        group: RESEARCHER_GROUPS.find((group) => group.id === item.group)?.title ?? item.group,
        label: item.label,
        cadence: item.cadence,
        verified: item.verified,
        feed: item.feed,
        methodology: item.methodology,
        updateFrequency: item.updateFrequency,
        coverage: item.coverage,
        unavailableReason: item.unavailableReason,
      })),
    };
  });
