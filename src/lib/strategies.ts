import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { uniqueStrategyOptions } from "@/domain/strategy-names";
import { listStrategies, type StoredStrategy } from "@/lib/strategy.functions";
import { useAuth } from "@/lib/auth";

export const STRATEGIES_KEY = ["strategies"] as const;

/** Every strategy the holder has saved, newest first. */
export function useStrategies() {
  const { user, ready } = useAuth();
  const fetchStrategies = useServerFn(listStrategies);
  return useQuery<StoredStrategy[]>({
    queryKey: STRATEGIES_KEY,
    queryFn: () => fetchStrategies(),
    enabled: ready && !!user,
    staleTime: 30_000,
  });
}

export function armedStrategy(list: readonly StoredStrategy[] | undefined): StoredStrategy | null {
  return list?.find((s) => s.armed) ?? null;
}

/**
 * The list every picker and strategy page shows: the same strategy saved
 * twice appears once (the armed record is never hidden), genuinely different
 * strategies that share a name get distinct labels, armed first.
 */
export function distinctStrategies(list: readonly StoredStrategy[]): StoredStrategy[] {
  return uniqueStrategyOptions(list);
}
