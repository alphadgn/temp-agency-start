import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { VenueChip } from "@/components/VenueSurface";
import { adminKnowledgeBase, adminWriteKnowledge } from "@/lib/knowledge-base.functions";

/** SUPER ADMIN only. The server function checks the role again. Holders never see this. */
export function KnowledgeBaseAdmin() {
  const list = useServerFn(adminKnowledgeBase);
  const write = useServerFn(adminWriteKnowledge);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["admin-knowledge-base"], queryFn: () => list() });
  const [id, setId] = useState<string | null>(null);
  const selected = q.data?.rows.find((row) => row.id === id) ?? null;
  const [form, setForm] = useState({
    terminology: "",
    mechanics: "",
    setupsThatWork: "",
    failurePatterns: "",
    sources: "",
  });
  const save = useMutation({
    mutationFn: () => {
      if (!selected) throw new Error("Pick a row.");
      const sources = form.sources
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const [title, url, dated] = line.split("|").map((part) => part.trim());
          return { title: title ?? "", url: url ?? "", dated: dated ?? "" };
        });
      return write({
        data: {
          id: selected.id,
          terminology: form.terminology,
          mechanics: form.mechanics,
          setupsThatWork: form.setupsThatWork,
          failurePatterns: form.failurePatterns,
          sources,
        },
      });
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["admin-knowledge-base"] }),
  });

  if (q.isLoading)
    return <p className="font-mono text-xs text-ink-muted">Reading the knowledge base.</p>;
  if (q.isError) return <p className="font-mono text-xs">The knowledge base could not be read.</p>;

  const open = (rowId: string) => {
    const row = q.data?.rows.find((item) => item.id === rowId);
    setId(rowId);
    setForm({
      terminology: row?.terminology ?? "",
      mechanics: row?.mechanics ?? "",
      setupsThatWork: row?.setupsThatWork ?? "",
      failurePatterns: row?.failurePatterns ?? "",
      sources: (row?.sources ?? [])
        .map((source) => [source.title, source.url, source.dated].filter(Boolean).join(" | "))
        .join("\n"),
    });
  };

  return (
    <section>
      <h2 className="text-xl">Strategy knowledge base</h2>
      <p className="mt-1 max-w-3xl text-sm text-ink-muted">
        Super admin only. {q.data?.due ?? 0} rows are due for research. Pending rows are created
        when a venue, coin or trading type is added. This screen does not place an order, and
        holders do not see it.
      </p>
      <ul className="mt-4 space-y-2">
        {(q.data?.rows ?? []).map((row) => (
          <li key={row.id}>
            <button
              type="button"
              className="min-h-11 w-full border-2 border-line bg-bg-raised p-3 text-left"
              onClick={() => open(row.id)}
            >
              <span className="flex flex-wrap items-center gap-2 font-mono text-xs">
                <VenueChip venue={row.venue} />
                <span>{row.venue}</span>
                <span>{row.coin || "desk"}</span>
                <span>{row.tradingType}</span>
                <span>{row.status}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {(q.data?.rows ?? []).length === 0 && (
        <p className="mt-3 text-sm">
          No knowledge rows yet. They appear after the migration and the next market-conditions run.
        </p>
      )}
      {selected && (
        <form
          className="mt-4 space-y-3 border-2 border-line bg-bg-raised p-3"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <h3 className="text-lg">
            {selected.venue} · {selected.coin || "desk"} · {selected.tradingType}
          </h3>
          {(["terminology", "mechanics", "setupsThatWork", "failurePatterns"] as const).map(
            (field) => (
              <label key={field} className="block text-sm">
                {field === "setupsThatWork"
                  ? "Setups that work"
                  : field === "failurePatterns"
                    ? "Failure patterns"
                    : field[0]!.toUpperCase() + field.slice(1)}
                <textarea
                  value={form[field]}
                  onChange={(event) => setForm({ ...form, [field]: event.target.value })}
                  rows={3}
                  className="mt-1 block w-full border-2 border-line bg-paper p-2 text-sm"
                />
              </label>
            ),
          )}
          <label className="block text-sm">
            Sources, one per line: title | url | YYYY-MM-DD
            <textarea
              value={form.sources}
              onChange={(event) => setForm({ ...form, sources: event.target.value })}
              rows={3}
              className="mt-1 block w-full border-2 border-line bg-paper p-2 font-mono text-xs"
            />
          </label>
          <button
            type="submit"
            disabled={save.isPending}
            className="stencil min-h-11 border-2 border-line bg-paper px-3 py-2 disabled:opacity-60"
          >
            {save.isPending ? "Saving..." : "Save research"}
          </button>
          {save.data && !save.data.ok && (
            <p className="font-mono text-xs text-tie">{save.data.detail}</p>
          )}
          {save.isError && <p className="font-mono text-xs text-tie">Not saved.</p>}
        </form>
      )}
    </section>
  );
}
