import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { seniorScorecardExample } from "@/domain/career-ladder";
import { adminStrategyFiles, amendCareerStrategyFile } from "@/lib/muse-qc.functions";

/** Super admin illustration. Contributions are computed from the configured weights. */
export function SeniorScorecardExample() {
  const card = seniorScorecardExample();
  const list = useServerFn(adminStrategyFiles);
  const amend = useServerFn(amendCareerStrategyFile);
  const qc = useQueryClient();
  const files = useQuery({ queryKey: ["career-strategy-files"], queryFn: () => list() });
  const [findingKey, setFindingKey] = useState("");
  const [note, setNote] = useState("");
  const save = useMutation({
    mutationFn: () => amend({ data: { findingKey, note } }),
    onSuccess: () => {
      setNote("");
      void qc.invalidateQueries({ queryKey: ["career-strategy-files"] });
    },
  });

  return (
    <section className="space-y-6">
      <div>
        <h2 className="text-xl">Senior Trader KPI scorecard</h2>
        <p className="mt-1 max-w-3xl text-sm text-ink-muted">Example only. This is not a TEMP&apos;s score. The contributions and total are calculated from the configured weights and the example ratings.</p>
        <table className="mt-3 w-full border-2 border-line text-sm">
          <thead>
            <tr className="border-b-2 border-line text-left font-mono text-xs">
              <th className="px-2 py-2">Category</th>
              <th className="px-2 py-2">Rating</th>
              <th className="px-2 py-2">Weight</th>
              <th className="px-2 py-2">Contribution</th>
            </tr>
          </thead>
          <tbody>
            {card.lines.map((row) => (
              <tr key={row.id} className="border-b border-line-soft">
                <td className="px-2 py-2">{row.name}</td>
                <td className="px-2 py-2 font-mono">{row.rating}</td>
                <td className="px-2 py-2 font-mono">{row.weight.toFixed(2)}</td>
                <td className="px-2 py-2 font-mono">{row.contribution?.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 font-mono text-sm">Total {card.total?.toFixed(2)} — {card.band} (3.75–4.49)</p>
      </div>

      <div>
        <h2 className="text-xl">Filed setups</h2>
        <p className="mt-1 max-w-3xl text-sm text-ink-muted">A Chief pass files these immediately. They stay paper and are never armed. Review here does not place an order.</p>
        {files.isLoading ? <p className="mt-2 font-mono text-xs">Reading filed setups.</p> : null}
        {files.isError ? <p className="mt-2 font-mono text-xs">Filed setups could not be read.</p> : null}
        <ul className="mt-3 space-y-2">
          {(files.data?.files ?? []).map((file) => (
            <li key={file.id} className="border-2 border-line bg-bg-raised p-3">
              <p className="font-mono text-xs">{file.findingKey} · PAPER · not armed</p>
              <p className="mt-1 text-sm">{file.title}</p>
              {file.amendmentNote ? <p className="mt-1 text-sm">{file.amendmentNote}</p> : null}
              {file.amendedAt ? <p className="mt-1 font-mono text-xs text-ink-muted">Amended {file.amendedAt}</p> : null}
            </li>
          ))}
        </ul>
        {(files.data?.files ?? []).length === 0 && !files.isLoading ? <p className="mt-2 text-sm">No filed setups yet.</p> : null}
        <form className="mt-4 space-y-2" onSubmit={(event) => { event.preventDefault(); save.mutate(); }}>
          <label className="block font-mono text-xs">Finding key
            <input className="mt-1 w-full border-2 border-line bg-paper px-2 py-1" value={findingKey} onChange={(event) => setFindingKey(event.target.value)} />
          </label>
          <label className="block font-mono text-xs">Chief amendment
            <textarea className="mt-1 w-full border-2 border-line bg-paper px-2 py-1" rows={3} value={note} onChange={(event) => setNote(event.target.value)} />
          </label>
          <button type="submit" className="stencil min-h-11 border-2 border-line bg-lime px-3" disabled={save.isPending}>Apply amendment</button>
          {save.isError ? <p className="text-sm">The amendment was not saved.</p> : null}
        </form>
      </div>
    </section>
  );
}
