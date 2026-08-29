import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { TempPortrait } from "@/components/TempPortrait";
import { COLLECTION_SIZE } from "@/domain/collection";
import { padTokenId } from "@/domain/seed";
import { ROSTER_NOTICE, foldRoster } from "@/domain/roster";
import { SESSION_NOTICE, useLedger } from "@/lib/ledger";

export const Route = createFileRoute("/start")({
  head: () => ({
    meta: [
      { title: "Hire a TEMP — TEMP Agency" },
      {
        name: "description",
        content:
          "Put a TEMP on your roster. Hiring opens its employment record with a hired event; nothing is checked on a chain.",
      },
      { property: "og:title", content: "Hire a TEMP" },
      {
        property: "og:description",
        content: "Pick a token, hire it, and it starts as an Intern on the Research desk.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: StartPage,
});

function StartPage() {
  const { events, append, nextEventId } = useLedger();
  const [tokenId, setTokenId] = useState(1);
  const [lastHired, setLastHired] = useState<number | null>(null);

  const roster = useMemo(() => foldRoster(events), [events]);
  const already = roster.some((r) => r.tempId === tokenId);
  const valid = Number.isInteger(tokenId) && tokenId >= 1 && tokenId <= COLLECTION_SIZE;

  const hire = () => {
    if (!valid || already) return;
    const at = Date.now();
    append({
      id: nextEventId(),
      at,
      tempId: tokenId,
      type: "hired",
      startingRank: "intern",
      note: `hired onto the roster as an Intern on the Research desk — ownership not verified on-chain`,
    });
    setLastHired(tokenId);
  };

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <h1 className="text-2xl">Hire a TEMP</h1>
      <p className="mt-2 max-w-3xl text-sm">
        Pick a token and hire it. It joins the roster as an Intern on the Research desk, with a
        hired event opening its employment record. It places nothing until it has earned the rank
        to reach a desk that can.
      </p>
      <p className="mt-2 max-w-3xl font-mono text-xs text-ink-muted">{ROSTER_NOTICE}</p>
      <p className="mt-1 max-w-3xl font-mono text-xs text-ink-faint">{SESSION_NOTICE}</p>

      <section className="panel mt-6 max-w-3xl p-4">
        <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
          <TempPortrait tokenId={valid ? tokenId : 1} />
          <div>
            <label className="stencil text-ink-muted" htmlFor="token">
              Token id, 1 to {COLLECTION_SIZE}
            </label>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input
                id="token"
                type="number"
                min={1}
                max={COLLECTION_SIZE}
                value={Number.isNaN(tokenId) ? "" : tokenId}
                onChange={(e) => setTokenId(Number(e.target.value))}
                className="w-32 border-2 border-line bg-paper px-2 py-2 font-mono text-sm"
              />
              <button
                type="button"
                onClick={hire}
                disabled={!valid || already}
                className="stencil border-2 border-line bg-lime px-4 py-2 hard-sm disabled:opacity-40"
              >
                Hire {valid ? padTokenId(tokenId) : ""}
              </button>
              <Link to="/collection" className="stencil underline">
                Browse the collection
              </Link>
            </div>

            <p className="mt-3 font-mono text-xs">
              {!valid
                ? `Token ids run 1 to ${COLLECTION_SIZE}.`
                : already
                  ? `${padTokenId(tokenId)} is already on your roster.`
                  : `${padTokenId(tokenId)} is not on your roster.`}
            </p>

            {lastHired !== null && (
              <p className="mt-2 font-mono text-xs text-on">
                {padTokenId(lastHired)} hired. Its record starts with one event.{" "}
                <Link to="/temps/$id" params={{ id: String(lastHired) }} className="underline">
                  Open its file
                </Link>
                .
              </p>
            )}
          </div>
        </div>
      </section>

      <section className="mt-8">
        <h2 className="text-xl">Roster</h2>
        <div className="mt-3 border-2 border-line bg-line">
          <div className="grid grid-cols-2 gap-[2px] sm:grid-cols-3 lg:grid-cols-6">
            {roster.map((entry) => (
              <Link
                key={entry.tempId}
                to="/temps/$id"
                params={{ id: String(entry.tempId) }}
                className="bg-paper p-2"
              >
                <TempPortrait tokenId={entry.tempId} />
                <div className="mt-2 font-mono text-xs">{padTokenId(entry.tempId)}</div>
                <div className="stencil text-ink-muted">
                  {entry.seeded ? "seeded record" : "hired this session"}
                </div>
              </Link>
            ))}
          </div>
        </div>
      </section>
    </main>
  );
}
