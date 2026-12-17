import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { SectionTabs } from "@/components/SectionTabs";
import { TradingRoadmapBoard } from "@/components/TradingRoadmapBoard";
import { getStaffStatus } from "@/lib/admin.functions";
import { useAuth } from "@/lib/auth";
import {
  readRoadmapProgress,
  setRoadmapItem,
  type RoadmapRow,
} from "@/lib/trading-roadmap.functions";

export const Route = createFileRoute("/_authenticated/trading-roadmap")({
  head: () => ({
    meta: [
      { title: "Trading Roadmap: TEMP Agency" },
      {
        name: "description",
        content:
          "Fifteen stages from account setup to autonomous paper trading and the separate path to live trading, with your own checklist and the system's readiness side by side.",
      },
      { property: "og:title", content: "Trading Roadmap: from setup to paper, then live" },
      {
        property: "og:description",
        content:
          "A guide in three phases. Your ticks are saved to your account and never change what the system is ready to do.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: TradingRoadmapPage,
});

function TradingRoadmapPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const key = ["roadmap-progress", user?.id ?? null];
  const read = useServerFn(readRoadmapProgress);
  const save = useServerFn(setRoadmapItem);
  const staffFn = useServerFn(getStaffStatus);
  const progress = useQuery({ queryKey: key, queryFn: () => read(), enabled: !!user });
  const staff = useQuery({
    queryKey: ["staff-status", user?.id ?? null],
    queryFn: () => staffFn(),
    enabled: !!user,
    staleTime: 60_000,
  });
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const [saveError, setSaveError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: (v: { key: string; done: boolean }) => save({ data: v }),
    onMutate: (v) => setSaving((s) => new Set(s).add(v.key)),
    // Only the saved row is written into the list, so a tick from another session is never overwritten.
    onSuccess: (row) => {
      setSaveError(null);
      qc.setQueryData<RoadmapRow[]>(key, (rows) => [
        ...(rows ?? []).filter((r) => r.key !== row.key),
        row,
      ]);
    },
    onError: () =>
      setSaveError(
        "That change was not saved, so the tick has not moved. Check your connection and try again.",
      ),
    onSettled: (_r, _e, v) =>
      setSaving((s) => {
        const next = new Set(s);
        next.delete(v.key);
        return next;
      }),
  });

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <SectionTabs section="agency" />
      <SectionTabs section="how" />
      {progress.isLoading || !user ? (
        <p className="roadmap-surface border-2 border-line p-6 font-mono text-sm">
          Reading your roadmap progress.
        </p>
      ) : progress.error ? (
        <div role="alert" className="roadmap-surface border-2 border-line p-6">
          <p className="text-sm text-tie">
            Your roadmap progress could not be read, so the roadmap is not shown with empty ticks.
          </p>
          <button
            type="button"
            onClick={() => void progress.refetch()}
            className="stencil mt-3 min-h-11 border-2 border-lime px-3 py-2 text-[11px] text-lime"
          >
            Try again
          </button>
        </div>
      ) : (
        <TradingRoadmapBoard
          rows={progress.data ?? []}
          saving={saving}
          saveError={saveError}
          onDismissError={() => setSaveError(null)}
          onToggle={(k, done) => mutation.mutate({ key: k, done })}
          isAdmin={staff.data?.role === "admin" || staff.data?.role === "super_admin"}
        />
      )}
    </main>
  );
}
