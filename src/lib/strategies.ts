import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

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
