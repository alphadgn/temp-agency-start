import { createMiddleware } from "@tanstack/react-start";

import { requireHolder } from "@/lib/holder-policy.server";

/** Holder pages and their server functions: a wallet login that holds a TEMP. */
export const requireHolderAuth = createMiddleware({ type: "function" }).server(async ({ next, context }) => {
  const userId = (context as unknown as { userId?: string }).userId;
  if (!userId) throw new Error("Unauthorized");
  await requireHolder(userId);
  return next();
});
