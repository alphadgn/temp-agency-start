import { useState } from "react";
import { VenueSurface } from "@/components/VenueSurface";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { addKrakenPairs, krakenAllowedPairs, removeKrakenPair } from "@/lib/kraken.functions";
import { PairPicker, pairLabel } from "@/components/PairPicker";
import { venueSelectedClass } from "@/lib/venue-style";
import { useConfirm } from "@/components/ConfirmDialog";

/** View and edit the holder's Kraken allowlist. Every change is a server call. */
export function KrakenTradingPairs({ onChanged }: { onChanged: () => Promise<unknown> }) {
  const read = useServerFn(krakenAllowedPairs);
  const add = useServerFn(addKrakenPairs);
  const remove = useServerFn(removeKrakenPair);
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ["kraken-allowed-pairs"], queryFn: () => read() });
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [askConfirm, confirmNode] = useConfirm();

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["kraken-allowed-pairs"] });
    await onChanged();
  };
  const rows = query.data?.allowlist ?? null;
  const current = new Set((rows ?? []).map((r) => r.id));
  const toAdd = picked.filter((p) => !current.has(p));

  return (
    <VenueSurface venue="kraken" id="kraken-pairs" className="mt-6 scroll-mt-24 border-2 border-line bg-bg-raised p-5">
      {confirmNode}
      <h2 className="stencil text-fg-muted">Trading pairs</h2>
      {query.isLoading ? (
        <p className="mt-3 font-mono text-sm">Reading your pairs…</p>
      ) : query.error || !query.data ? (
        <p className="mt-3 font-mono text-sm">Your pairs could not be read.</p>
      ) : rows === null ? (
        <p className="mt-3 font-mono text-sm">
          Unrestricted: any spot pair Kraken lists is permitted. There is no list to edit.
        </p>
      ) : (
        <>
          {rows.length === 0 ? (
            <p className="mt-3 font-mono text-sm">
              No pair is permitted: the list is empty, which is not the same as unrestricted.
            </p>
          ) : (
            <div className="mt-3 overflow-x-auto border-2 border-line bg-paper">
              <table className="stack-sm w-full sm:min-w-[36rem] border-collapse text-left font-mono text-xs">
                <thead>
                  <tr className="border-b-2 border-line">
                    {["pair", "base", "quote", "tradable now", "min order", "armed strategy", ""].map((h) => (
                      <th key={h} scope="col" className="stencil px-3 py-2 text-fg-muted">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className="border-b-2 border-line-soft">
                      <td className="px-3 py-2 font-bold">{pairLabel(r.id)}</td>
                      <td className="px-3 py-2">{r.base}</td>
                      <td className="px-3 py-2">{r.quote}</td>
                      <td className="px-3 py-2">{r.tradable ? "yes" : "not online at Kraken"}</td>
                      <td className="px-3 py-2 tabular-nums">
                        {r.orderMin === null ? "unknown" : `${r.orderMin} ${r.base}`}
                      </td>
                      <td className="px-3 py-2">{r.usedByArmedStrategy ? "used" : "not used"}</td>
                      <td className="px-3 py-2">
                        <button
                          type="button"
                          disabled={busy}
                          className="border-2 border-line px-2 py-1 text-[11px] uppercase disabled:opacity-50"
                          onClick={async () => {
                            const warn = r.usedByArmedStrategy
                              ? " Your armed strategy uses it, so its trades on this pair will be refused."
                              : "";
                            if (!(await askConfirm({ title: `Remove ${pairLabel(r.id)}?`, lines: [`It leaves your allowed pairs.${warn}`, "Nothing is cancelled or sold."], confirmLabel: "Remove" }))) return;
                            setBusy(true);
                            try {
                              const res = await remove({ data: { pair: r.id } });
                              setNotice(res.detail);
                              if (res.ok) await refresh();
                            } catch {
                              setNotice("The pair could not be removed just now. Nothing changed.");
                            } finally {
                              setBusy(false);
                            }
                          }}
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="mt-4">
            <span className="stencil text-fg-muted">Add pairs from Kraken's spot list</span>
            <PairPicker value={picked} onChange={setPicked} />
            <button
              type="button"
              disabled={busy || toAdd.length === 0}
              className={`mt-2 border-2 border-line px-3 py-2 text-xs font-bold uppercase tracking-wide disabled:cursor-not-allowed disabled:opacity-50 ${venueSelectedClass("kraken")}`}
              onClick={async () => {
                setBusy(true);
                try {
                  const res = await add({ data: { pairs: toAdd.slice(0, 20) } });
                  setNotice(res.detail);
                  if (res.ok) {
                    setPicked([]);
                    await refresh();
                  }
                } catch {
                  setNotice("The pairs could not be added just now. Nothing changed.");
                } finally {
                  setBusy(false);
                }
              }}
            >
              {toAdd.length === 0 ? "Pick pairs to add" : `Add ${toAdd.length} pair${toAdd.length === 1 ? "" : "s"}`}
            </button>
          </div>
        </>
      )}
      {notice && <p className="mt-3 font-mono text-sm" role="status">{notice}</p>}
    </VenueSurface>
  );
}
