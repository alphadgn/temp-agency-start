import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { PromotionBenchmarkReport } from "@/components/PromotionBenchmarkReport";
import { adminPromotionBenchmark } from "@/lib/admin.functions";

export function PromotionBenchmarkPanel() {
  const read = useServerFn(adminPromotionBenchmark);
  const q = useQuery({ queryKey: ["admin-promotion-benchmark"], queryFn: () => read() });
  if (q.isLoading) return <p className="font-mono text-xs">Loading...</p>;
  if (q.error || !q.data)
    return <p className="font-mono text-xs text-tie">Promotion benchmark could not be read.</p>;
  return <PromotionBenchmarkReport view={q.data} />;
}
