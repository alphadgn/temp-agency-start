import { createFileRoute, redirect } from "@tanstack/react-router";

import { strategyRedirectTarget } from "@/domain/strategy-sources";
import { listStrategies, type StoredStrategy } from "@/lib/strategy.functions";
import { STRATEGIES_KEY, armedStrategy } from "@/lib/strategies";

/**
 * /strategy is a menu, not a page: old links and deep links land on a source
 * page. An old ?tab= wins; otherwise the armed strategy's source; otherwise
 * the first source. A slow or failed read never holds the holder here.
 */
export const Route = createFileRoute("/_authenticated/strategy/")({
  beforeLoad: async ({ context, location }) => {
    const tab = (location.search as Record<string, unknown>)["tab"];
    let armed: StoredStrategy | null = null;
    if (typeof tab !== "string") {
      try {
        const list = await Promise.race([
          context.queryClient.fetchQuery({
            queryKey: STRATEGIES_KEY,
            queryFn: () => listStrategies(),
            staleTime: 30_000,
          }),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 2_500)),
        ]);
        armed = armedStrategy(list ?? undefined);
      } catch {
        armed = null;
      }
    }
    throw redirect({
      to: "/strategy/$source",
      params: { source: strategyRedirectTarget(tab, armed) },
      ...(location.hash ? { hash: location.hash } : {}),
      replace: true,
    });
  },
});
