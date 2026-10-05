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

/** Hide identical house copies in a picker, never hiding the armed record. */
export function distinctStrategies(list: readonly StoredStrategy[]): StoredStrategy[] {
  const seen = new Set<string>();
  return [...list].sort((a, b) => Number(b.armed) - Number(a.armed)).filter((s) => {
    if (s.source !== "house") return true;
    const key = s.kind + JSON.stringify(s.rules.map((r) => ({ ...r, notes: undefined })));
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
