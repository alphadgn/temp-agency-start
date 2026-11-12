import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { RefreshCw, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { readHolderBalance, confirmHolderBalance } from "@/lib/holder-balance.functions";
import { balanceConfirmationProblem, type BalanceSnapshot } from "@/domain/balance-confirmation";
import { formatUsd } from "@/domain/financial";
import { useAuth } from "@/lib/auth";
export function HolderBalanceConfirmation({ venue, onConfirmed }: { venue: BalanceSnapshot["venue"]; onConfirmed?: () => void }) {
  const { user } = useAuth();
  const read = useServerFn(readHolderBalance);
  const confirm = useServerFn(confirmHolderBalance);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["holder-balance", user?.id, venue], queryFn: () => read({ data: { venue } }), staleTime: 0 });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const b = q.data;
  const problem = b ? balanceConfirmationProblem(b, Date.now()) : "Reading your real balance.";
  async function accept() {
    if (!b || problem || b.totalUsd === null || b.availableUsd === null || b.readAtMs === null) return;
    setBusy(true); setMessage("");
    try { await confirm({ data: { venue, totalUsd: b.totalUsd, availableUsd: b.availableUsd, readAtMs: b.readAtMs } }); setMessage("Real balance confirmed. Live funds checks still run before every order."); await qc.invalidateQueries({ queryKey: ["balance-confirmed"] }); onConfirmed?.(); }
    catch (e) { setMessage(e instanceof Error ? e.message : "The confirmation could not be saved."); }
    finally { setBusy(false); }
  }
  return <section className="my-3 border-y-2 border-line-soft py-3" aria-label="Real balance confirmation">
    <h3 className="text-sm">Real balance confirmation</h3>
    <p className="mt-1 font-mono text-xs">LIVE · real funds · {venue}</p>
    <p className="mt-1 font-mono text-xs text-ink-muted">Live unlock + Analyst agent. Approval and every safety gate still apply; confirmation never activates trading.</p>
    {b && <dl className="mt-2 grid grid-cols-2 gap-2 font-mono text-xs"><dt>Total value</dt><dd>{b.totalUsd === null ? "unknown" : formatUsd(b.totalUsd)}</dd><dt>Available funds</dt><dd>{b.availableUsd === null ? "unknown" : formatUsd(b.availableUsd)}</dd><dt>Source</dt><dd className="break-words">{b.note}</dd><dt>Read time</dt><dd>{b.readAtMs === null ? "unknown" : `${new Date(b.readAtMs).toISOString().slice(0,19).replace("T", " ")} UTC`}</dd></dl>}
    {problem && <p className="mt-2 font-mono text-xs text-ink-muted">{problem}</p>}
    {q.error && <p role="alert" className="mt-2 font-mono text-xs text-tie">{q.error.message}</p>}
    <div className="mt-2 flex flex-wrap gap-2"><Button variant="outline" className="min-h-11 rounded-none border-2 font-mono text-xs" disabled={busy || q.isFetching} onClick={() => { setMessage(""); void q.refetch(); }}><RefreshCw />Refresh balance</Button><Button variant="outline" className="min-h-11 rounded-none border-2 font-mono text-xs" disabled={busy || q.isFetching || !!problem} onClick={() => void accept()}><ShieldCheck />{busy ? "Confirming..." : "Confirm real balance"}</Button></div>
    {message && <p role="status" className="mt-2 font-mono text-xs">{message}</p>}
  </section>;
}