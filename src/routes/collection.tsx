import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { TempPortrait } from "@/components/TempPortrait";
import { COLLECTION_SIZE, DATASET_NOTICE, fetchMetadata } from "@/domain/collection";
import { padTokenId } from "@/domain/seed";
import { foldRoster } from "@/domain/roster";
import { useLedger } from "@/lib/ledger";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/collection")({
  head: () => ({
    meta: [
      { title: "Collection — 2,222 TEMPs" },
      {
        name: "description",
        content:
          "Every issued TEMP, one page at a time. Open a token to read the traits its metadata actually carries.",
      },
      { property: "og:title", content: "Collection — 2,222 TEMPs" },
      {
        property: "og:description",
        content: "Browse the issued collection and see which TEMPs are on your roster.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: CollectionPage,
});

const PAGE_SIZE = 48;
const PAGES = Math.ceil(COLLECTION_SIZE / PAGE_SIZE);

function TraitPanel({ tokenId, onClose }: { tokenId: number; onClose: () => void }) {
  const query = useQuery({
    queryKey: ["token-metadata", tokenId],
    queryFn: ({ signal }) => fetchMetadata(tokenId, signal),
    staleTime: 5 * 60 * 1000,
    retry: false,
  });

  return (
    <aside className="panel mt-4 p-4" aria-live="polite">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="stencil text-ink-muted">Token</div>
          <h2 className="mt-1 text-lg">{padTokenId(tokenId)}</h2>
        </div>
        <button type="button" onClick={onClose} className="stencil border-2 border-line px-3 py-2">
          Close
        </button>
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-[10rem_1fr]">
        <TempPortrait tokenId={tokenId} />
        <div>
          {query.isPending && (
            <p className="font-mono text-sm text-ink-muted">
              Reading metadata from the gateways, in order.
            </p>
          )}
          {query.isError && (
            <p className="font-mono text-sm text-tie">
              No gateway answered for this token. Traits are unknown, not empty.
            </p>
          )}
          {query.data && (
            <>
              {query.data.name && <div className="font-mono text-sm">{query.data.name}</div>}
              {query.data.traits.length === 0 ? (
                <p className="mt-2 font-mono text-sm text-ink-muted">
                  The metadata for this token carries no traits.
                </p>
              ) : (
                <div className="mt-2 border-2 border-line bg-line">
                  <div className="grid grid-cols-1 gap-[2px] sm:grid-cols-2">
                    {query.data.traits.map((t) => (
                      <div key={`${t.trait_type}-${t.value}`} className="bg-paper p-3">
                        <div className="stencil text-ink-muted">{t.trait_type}</div>
                        <div className="mt-1 font-mono text-sm">{t.value}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <div className="mt-4 border-t-2 border-line-soft pt-3">
        <Link to="/start" className="stencil underline">
          Hire this TEMP on the hire page
        </Link>
      </div>
    </aside>
  );
}

function CollectionPage() {
  const { events } = useLedger();
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);

  const rosterIds = useMemo(
    () => new Set(foldRoster(events).map((r) => r.tempId)),
    [events],
  );

  const ids = useMemo(() => {
    const start = page * PAGE_SIZE + 1;
    const end = Math.min(COLLECTION_SIZE, start + PAGE_SIZE - 1);
    const out: number[] = [];
    for (let i = start; i <= end; i += 1) out.push(i);
    return out;
  }, [page]);

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <h1 className="text-2xl">Collection</h1>
      <p className="mt-2 max-w-3xl text-sm">
        {COLLECTION_SIZE.toLocaleString("en-US")} TEMPs were issued. This page shows {PAGE_SIZE} at
        a time; the rest are not mounted. Every frame keeps its square whether or not a gateway
        answers, so a slow portrait never moves the page.
      </p>
      <p className="mt-2 max-w-3xl font-mono text-xs text-ink-muted">{DATASET_NOTICE}</p>

      <div className="mt-5 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setPage((p) => Math.max(0, p - 1))}
          disabled={page === 0}
          className="stencil border-2 border-line bg-paper px-3 py-2 disabled:opacity-40"
        >
          Previous
        </button>
        <span className="font-mono text-xs">
          page {page + 1} of {PAGES} — {padTokenId(ids[0] ?? 1)} to{" "}
          {padTokenId(ids[ids.length - 1] ?? 1)}
        </span>
        <button
          type="button"
          onClick={() => setPage((p) => Math.min(PAGES - 1, p + 1))}
          disabled={page >= PAGES - 1}
          className="stencil border-2 border-line bg-paper px-3 py-2 disabled:opacity-40"
        >
          Next
        </button>

        <label className="stencil ml-auto text-ink-muted" htmlFor="jump">
          Go to token
        </label>
        <input
          id="jump"
          type="number"
          min={1}
          max={COLLECTION_SIZE}
          className="w-28 border-2 border-line bg-paper px-2 py-2 font-mono text-xs"
          onChange={(e) => {
            const n = Number(e.target.value);
            if (!Number.isFinite(n) || n < 1 || n > COLLECTION_SIZE) return;
            setPage(Math.floor((n - 1) / PAGE_SIZE));
            setSelected(n);
          }}
        />
      </div>

      {selected !== null && <TraitPanel tokenId={selected} onClose={() => setSelected(null)} />}

      <section className="mt-5 border-2 border-line bg-line">
        <div className="grid grid-cols-2 gap-[2px] sm:grid-cols-4 lg:grid-cols-6">
          {ids.map((id) => {
            const hired = rosterIds.has(id);
            return (
              <button
                key={id}
                type="button"
                onClick={() => setSelected(id)}
                aria-pressed={selected === id}
                className={cn(
                  "bg-paper p-2 text-left",
                  selected === id && "bg-lime",
                )}
              >
                <TempPortrait tokenId={id} />
                <div className="mt-2 flex items-baseline justify-between">
                  <span className="font-mono text-xs">{padTokenId(id)}</span>
                  <span
                    className={cn(
                      "stencil",
                      hired ? "text-on" : "text-ink-faint",
                    )}
                  >
                    {hired ? "on roster" : "not hired"}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </main>
  );
}
