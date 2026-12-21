import { createFileRoute, Link } from "@tanstack/react-router";
import { StrategyLink } from "@/components/StrategyLink";
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { AgentWindow } from "@/components/AgentWindow";
import { TempPortrait } from "@/components/TempPortrait";
import { padTokenId } from "@/domain/token";
import { DESK_TITLE, RANK_TITLE } from "@/domain/events";
import { defaultHireDesk } from "@/domain/desks";
import { foldCareer } from "@/domain/career";
import {
  SIGNING_MEANS,
  TEMP_CHAIN_ID,
  TEMP_CONTRACT,
  TEMP_EXPLORER,
  TEMP_OPENSEA_URL,
  shortAddress,
} from "@/domain/chain";
import { listWallets, myTemps } from "@/lib/chain.functions";
import { hireTemps, listAssignments, standDown } from "@/lib/assignments.functions";
import { getTradingControl } from "@/lib/trading.functions";
import { DeskStatusPanel } from "@/components/DeskStatusPanel";
import { useLedger } from "@/lib/ledger";
import { cn } from "@/lib/utils";
import { SectionTabs } from "@/components/SectionTabs";
import { Button } from "@/components/ui/button";
import { availableHireIds } from "@/domain/hire-eligibility";

export const Route = createFileRoute("/_authenticated/hire")({
  head: () => ({
    meta: [
      { title: "Hire your TEMPs: TEMP Agency" },
      {
        name: "description",
        content:
          "Connect the wallet that holds your TEMPs, read them off Robinhood Chain, hire them onto your roster and start training.",
      },
      { property: "og:title", content: "Hire your TEMPs" },
      {
        property: "og:description",
        content:
          "Ownership is read from the contract with ‘ownerOf’. Signing proves you control the address and nothing else.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: HirePage,
});

/** The holder's picks on this page, kept in the browser so a refresh loses nothing. */
const DRAFT_KEY = "temp-hire-draft-v1";

interface HireDraft {
  selected: number[];
}

function readDraft(): Partial<HireDraft> | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    return raw ? (JSON.parse(raw) as Partial<HireDraft>) : null;
  } catch {
    return null;
  }
}

function writeDraft(draft: HireDraft): void {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  } catch {
    /* private window: the picks just are not kept */
  }
}

function HirePage() {
  const { events, reload } = useLedger();
  const wallets = useServerFn(listWallets);
  const holdings = useServerFn(myTemps);
  const hire = useServerFn(hireTemps);
  const postings = useServerFn(listAssignments);
  const stand = useServerFn(standDown);

  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [hired, setHired] = useState(false);

  // Bring back the picks from before a refresh, then keep them as they change.
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    const d = readDraft();
    if (d && Array.isArray(d.selected)) setSelected(new Set(d.selected));
    setRestored(true);
  }, []);
  useEffect(() => {
    if (!restored) return;
    writeDraft({ selected: [...selected] });
  }, [restored, selected]);

  const readControl = useServerFn(getTradingControl);
  const queryClient = useQueryClient();
  const controlQuery = useQuery({
    queryKey: ["trading-control"],
    queryFn: () => readControl({ data: undefined }),
  });
  const automaticNow = controlQuery.data?.automatic;

  const walletQuery = useQuery({ queryKey: ["wallets"], queryFn: () => wallets() });
  const heldQuery = useQuery({
    queryKey: ["held-temps"],
    queryFn: () => holdings({ data: { refresh: false } }),
    enabled: (walletQuery.data?.length ?? 0) > 0,
    refetchInterval: 60_000,
  });
  const postingQuery = useQuery({ queryKey: ["assignments"], queryFn: () => postings(), refetchInterval: 30_000 });
  const postedDesk = useMemo(
    () =>
      new Map(
        (postingQuery.data ?? []).filter((a) => a.active).map((a) => [a.tempId, a.desk] as const),
      ),
    [postingQuery.data],
  );

  const refreshChain = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await holdings({ data: { refresh: true } });
      await heldQuery.refetch();
      setNotice("The owner map was read from the contract again.");
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "The chain could not be read.");
    } finally {
      setBusy(false);
    }
  };

  const held = heldQuery.data?.tokenIds ?? [];
  const employmentKnown = postingQuery.isSuccess && !postingQuery.error;
  const available = employmentKnown ? availableHireIds(held, postedDesk) : [];
  const selectedIds = employmentKnown
    ? availableHireIds([...selected].filter((id) => held.includes(id)), postedDesk)
    : [];
  const selectedCount = selectedIds.length;
  useEffect(() => {
    if (!employmentKnown || !heldQuery.isSuccess) return;
    setSelected((previous) => {
      const next = availableHireIds([...previous].filter((id) => held.includes(id)), postedDesk);
      return next.length === previous.size ? previous : new Set(next);
    });
  }, [employmentKnown, heldQuery.isSuccess, held, postedDesk]);
  const careers = useMemo(
    () => new Map(held.map((id) => [id, foldCareer(id, events)])),
    [held, events],
  );

  const toggle = (id: number) =>
    setSelected((prev) => {
      if (busy || !employmentKnown || postedDesk.has(id)) return prev;
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const submit = async () => {
    setBusy(true);
    setProblem(null);
    setNotice(null);
    const ids = selectedIds;
    try {
      if (!employmentKnown) throw new Error("Employment could not be checked. Nothing was hired.");
      if (ids.length === 0) throw new Error("Pick at least one TEMP.");
      setProgress(`Hiring ${ids.length} TEMP${ids.length === 1 ? "" : "s"} and verifying ownership on-chain...`);
      const res = await hire({ data: { tempIds: ids } });
      const summary =
        res.hired === 0 && res.posted === 0
          ? "Nothing was hired."
          : `${res.hired} hired, ${res.posted} added to your roster. Training starts in the background.`;
      setNotice([summary, ...res.skipped].join(" "));
      setHired(res.posted > 0);
      setSelected(new Set());
      void queryClient.invalidateQueries({ queryKey: ["trading-control"] });
      void queryClient.invalidateQueries({ queryKey: ["desk-status"] });
      await postingQuery.refetch();
      reload();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "Nothing was hired.");
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const connected = (walletQuery.data?.length ?? 0) > 0;

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <SectionTabs section="temps" />
      <h1 className="text-2xl">Hire your TEMPs</h1>
      <p className="mt-2 max-w-3xl text-sm">Connect the wallet that holds your TEMPs.</p>
      <p className="mt-1 max-w-3xl font-mono text-xs text-ink-faint">
        Contract{" "}
        <a
          className="underline"
          href={`${TEMP_EXPLORER}/address/${TEMP_CONTRACT}`}
          target="_blank"
          rel="noreferrer"
        >
          {TEMP_CONTRACT}
        </a>{" "}
        · chain {TEMP_CHAIN_ID}
      </p>

      {problem && (
        <p className="mt-4 border-2 border-tie p-3 font-mono text-xs" role="alert">
          {problem}
        </p>
      )}
      {notice && (
        <p className="mt-4 border-2 border-line bg-sunk p-3 font-mono text-xs" role="status">
          {notice}
        </p>
      )}

      <section className="panel mt-6 p-4">
        <h2 className="text-xl">Wallet</h2>
        <p className="mt-1 font-mono text-xs text-ink-muted">{SIGNING_MEANS}</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {connected && (
            <button
              type="button"
              onClick={() => void refreshChain()}
              disabled={busy}
              className="stencil border-2 border-line bg-paper px-4 py-2 hard-sm disabled:opacity-40"
            >
              Read the chain again
            </button>
          )}
        </div>
        <ul className="mt-3 font-mono text-xs">
          {(walletQuery.data ?? []).map((w) => (
            <li key={w.address}>
              {shortAddress(w.address)}: verified {new Date(w.verifiedAt).toISOString()}
            </li>
          ))}
          {!connected && <li className="text-ink-muted">No wallet verified yet.</li>}
        </ul>
        {heldQuery.data && (
          <p className="mt-2 font-mono text-xs text-ink-faint">
            Provider {heldQuery.data.provider}. Read {heldQuery.data.readAtIso}
            {heldQuery.data.cached ? " (cached, not read just now)" : " (read just now)"}.
            {heldQuery.data.note ? ` ${heldQuery.data.note}` : ""}
          </p>
        )}
      </section>

      <div className="flex flex-col">
      <section className="mt-8">
        <h2 className="text-xl">What this wallet holds</h2>
        {!connected ? (
          <p className="mt-2 border-2 border-line bg-sunk p-3 text-sm">
            Step one: tap Connect wallet at the top of the page. Your TEMPs appear here the moment
            it is verified, read straight from the contract.
          </p>
        ) : heldQuery.isLoading ? (
          <p className="mt-2 font-mono text-xs text-ink-muted">
            Reading ‘ownerOf’ across 2,222 ids.
          </p>
        ) : heldQuery.error ? (
          <p className="mt-2 font-mono text-xs text-tie">
            The chain could not be read: {String(heldQuery.error)}
          </p>
        ) : held.length === 0 ? (
          <div className="mt-3 border-2 border-line bg-paper p-4 hard-sm">
            <p className="font-display text-lg uppercase">No TEMP in this wallet</p>
            <p className="mt-1 text-sm">
              The contract says this wallet holds no TEMP Agency NFT, so there is nobody to hire
              yet. Get one on OpenSea, then come back: it shows up here as soon as it lands in your
              wallet.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <a
                href={TEMP_OPENSEA_URL}
                target="_blank"
                rel="noreferrer"
                className="stencil border-2 border-line bg-lime px-4 py-2 hard-sm"
              >
                Get a TEMP on OpenSea ↗
              </a>
              <button
                type="button"
                onClick={() => void refreshChain()}
                disabled={busy}
                className="stencil border-2 border-line bg-paper px-4 py-2 hard-sm disabled:opacity-40"
              >
                I just bought one: read again
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <p className="text-sm">
                You hold {held.length} TEMP{held.length === 1 ? "" : "s"}. Tap the ones you want to
                hire.
              </p>
              <Button
                type="button"
                variant="outline"
                disabled={busy || available.length === 0}
                onClick={() => setSelected(new Set(available))}
                className="stencil border-2 border-line bg-paper px-3 py-1 hard-sm"
              >
                Select all
              </Button>
              {selectedCount > 0 && (
                <button
                  type="button"
                  onClick={() => setSelected(new Set())}
                  className="stencil border-2 border-line bg-paper px-3 py-1"
                >
                  Clear ({selectedCount})
                </button>
              )}
            </div>
            {!employmentKnown ? (
              <p className="mt-2 font-mono text-xs text-ink-muted" role="status">
                {postingQuery.error ? "Employment could not be checked. Hiring is unavailable." : "Checking employment..."}
              </p>
            ) : available.length === 0 ? (
              <p className="mt-2 font-mono text-xs text-ink-muted">All held TEMPs are currently employed.</p>
            ) : null}
            <AgentWindow ids={held} label="Your held TEMPs" className="mt-3">
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
              {held.map((id) => {
                const career = careers.get(id);
                const posting = postedDesk.get(id);
                const employed = postedDesk.has(id);
                const picked = !employed && selectedIds.includes(id);
                return (
                  <Button
                    key={id}
                    type="button"
                    data-agent-id={id}
                    onClick={() => toggle(id)}
                    variant="outline"
                    disabled={busy || !employmentKnown || employed}
                    aria-pressed={picked}
                    className={cn(
                      "block h-auto whitespace-normal border-2 border-line bg-paper p-2 text-left hard-sm disabled:cursor-not-allowed",
                      employed && "bg-sunk opacity-60",
                      picked && "outline outline-2 outline-lime",
                    )}
                  >
                    <TempPortrait tokenId={id} src={heldQuery.data?.images?.[id]} />
                    <div className="mt-2 font-mono text-xs">{padTokenId(id)}</div>
                    {heldQuery.data?.rarity?.[id] !== undefined && (
                      <div className="font-mono text-[10px] text-ink-muted">
                        Rarity #{heldQuery.data.rarity[id]}
                      </div>
                    )}
                    <div className="stencil text-ink-muted">
                      {career ? RANK_TITLE[career.rank] : "Intern"}
                    </div>
                    <div className="mt-1 font-mono text-[10px] text-ink-muted">
                      {posting
                        ? `EMPLOYED · ${DESK_TITLE[posting]}`
                        : picked
                          ? "Picked to hire"
                          : "Not hired yet"}
                    </div>
                  </Button>
                );
              })}
            </div>
            </AgentWindow>
          </>
        )}
      </section>

      {held.length > 0 && (
        <section className={cn("panel mt-8 p-4", selectedCount > 0 && "order-first")}>
          <h2 className="text-xl">Hire selected TEMPs</h2>
          <p className="mt-1 text-sm text-ink-muted">
            Hiring adds your selected TEMPs to your roster and starts their training in the background.
            Your account&apos;s Strategy and Trading Configuration control the market they trade.
          </p>

          {selectedCount === 0 ? (
            <p className="mt-3 border-2 border-line-soft bg-sunk p-3 text-sm">
              Tap one or more TEMPs below to select them for hiring.
            </p>
          ) : (
            <AgentWindow ids={selectedIds} label="TEMPs picked to hire" className="mt-3">
            <ul className="grid gap-2 sm:grid-cols-2">
              {selectedIds.map((id) => {
                const rank = careers.get(id)?.rank ?? "intern";
                const targetDesk = defaultHireDesk(rank);
                return (
                  <li key={id} data-agent-id={id} className="flex items-center gap-3 border-2 border-line bg-paper p-2.5 hard-sm">
                    <div className="w-12 shrink-0">
                      <TempPortrait tokenId={id} src={heldQuery.data?.images?.[id]} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="font-mono text-xs font-semibold">
                        {padTokenId(id)} · {RANK_TITLE[rank]}
                      </div>
                      <div className="font-mono text-[11px] text-ink-muted">
                        {`Starts on ${DESK_TITLE[targetDesk]}`}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
            </AgentWindow>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-4 border-y-2 border-line-soft py-3">
            <StrategyLink page={{ venue: "user-data", category: "crypto" }} className="stencil underline">Choose your strategy</StrategyLink>
            <Link to="/live-trading" className="stencil underline">Trading Configuration</Link>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button
              type="button"
              onClick={() => void submit()}
              disabled={busy || !employmentKnown || selectedCount === 0}
              className="stencil min-h-11 cursor-pointer border-2 border-line bg-lime px-4 py-2 text-ink hard-sm disabled:cursor-not-allowed disabled:opacity-40"
            >
              {busy
                ? `Hiring ${selectedCount} TEMP${selectedCount === 1 ? "" : "s"}...`
                : `Hire ${selectedCount} TEMP${selectedCount === 1 ? "" : "s"}`}
            </Button>
            {progress && (
              <span className="font-mono text-xs text-ink-muted" role="status">
                {progress}
              </span>
            )}
          </div>
          {problem && (
            <p className="mt-3 border-2 border-tie p-3 font-mono text-xs text-tie" role="alert">
              {problem}
            </p>
          )}
          {notice && (
            <p className="mt-3 border-2 border-line bg-sunk p-3 font-mono text-xs" role="status">
              {notice}
            </p>
          )}
          <p className="mt-2 font-mono text-xs text-ink-faint">
            After hiring, each new TEMP trains itself in the background (about two and a half hours)
            and then works under your account strategy:{" "}
            {automaticNow
              ? "it places trades by itself, inside your caps."
              : "every trade it finds pops up for you to accept or cancel."}
          </p>
        </section>
      )}
      </div>

      {(hired || (postingQuery.data ?? []).some((a) => a.active)) && (
        <DeskStatusPanel className="mt-8" />
      )}

      <section className="mt-8">
        <h2 className="text-xl">Current postings</h2>
        {(postingQuery.data ?? []).filter((a) => a.active).length === 0 ? (
          <p className="mt-2 text-sm">No TEMP is posted to a desk.</p>
        ) : (
          <ul className="mt-3 border-2 border-line bg-paper">
            {(postingQuery.data ?? [])
              .filter((a) => a.active)
              .map((a) => (
                <li
                  key={a.id}
                  className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-line-soft p-3 last:border-b-0"
                >
                  <span className="font-mono text-xs">
                    {padTokenId(a.tempId)} · {DESK_TITLE[a.desk]} · {a.venue} · {a.mode}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      await stand({ data: { assignmentId: a.id } });
                      await postingQuery.refetch();
                    }}
                    className="stencil border-2 border-line bg-paper px-3 py-1"
                  >
                    Stand down
                  </button>
                </li>
              ))}
          </ul>
        )}
      </section>
    </main>
  );
}
