import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useConfirm } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { startRobinhoodMcpConnect, robinhoodMcpStatus, verifyRobinhoodMcp, disconnectRobinhoodMcp } from "@/lib/robinhood-mcp.functions";

export function RobinhoodAgenticPanel() {
  const qc = useQueryClient();
  const start = useServerFn(startRobinhoodMcpConnect);
  const read = useServerFn(robinhoodMcpStatus);
  const verify = useServerFn(verifyRobinhoodMcp);
  const disconnect = useServerFn(disconnectRobinhoodMcp);
  const q = useQuery({ queryKey: ["robinhood-mcp-status"], queryFn: () => read() });
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("robinhood_mcp");
    const messages: Record<string, string> = { connected: "Robinhood Agentic authorized. Verify to read the account balance.", tools_unverified: "Authorized, but tools could not be inspected. Press Verify to retry.", denied: "Robinhood authorization was cancelled.", failed: "Robinhood authorization expired or could not complete. Connect again." };
    setNotice(value ? messages[value] ?? null : null);
  }, []);
  const refresh = () => qc.invalidateQueries({ queryKey: ["robinhood-mcp-status"] });
  const c = useMutation({ mutationFn: () => start(), onSuccess: ({ authorizationUrl }) => { window.location.assign(authorizationUrl); } });
  const v = useMutation({ mutationFn: () => verify(), onSuccess: refresh });
  const d = useMutation({ mutationFn: () => disconnect(), onSuccess: refresh });
  const [askConfirm, confirmNode] = useConfirm();
  return <section className="mt-5 border-t-2 border-line pt-4" aria-label="Robinhood Agentic MCP">
    {confirmNode}
    <h3 className="text-base">Robinhood Agentic (MCP)</h3>
    <p className="mt-2 text-sm text-ink-muted">Equities · dedicated Robinhood Agentic account · beta access required.</p>
    <p className="mt-2 font-mono text-xs" role="status">{q.isPending ? "Checking..." : q.isError ? "Connection status unavailable" : q.data?.connected ? "Connected" : "Not connected"}{q.data?.accountLabel ? ` · ${q.data.accountLabel}` : ""}</p>
    {q.data?.expiresAt && <p className="mt-1 font-mono text-xs">Token expiry: {new Date(q.data.expiresAt).toLocaleString()} · refreshed on server when needed</p>}
    <div className="mt-3 flex flex-wrap gap-2">
      <Button variant="outline" size="sm" disabled={c.isPending || q.isPending} onClick={() => c.mutate()}>{c.isPending ? "Connecting..." : q.data?.connected ? "Reconnect" : "Connect"}</Button>
      <Button variant="outline" size="sm" disabled={!q.data?.connected || v.isPending} onClick={() => v.mutate()}>{v.isPending ? "Verifying..." : "Verify"}</Button>
      <Button variant="outline" size="sm" disabled={!q.data?.connected || d.isPending} onClick={() => { void askConfirm({ title: "Disconnect Robinhood Agentic?", lines: ["This removes this app's saved authorization, not your positions."], confirmLabel: "Disconnect" }).then((yes) => { if (yes) d.mutate(); }); }}>Disconnect</Button>
    </div>
    {notice && <p className="mt-2 text-xs">{notice}</p>}
    {(c.error || v.error || d.error) && <p role="alert" className="mt-2 text-xs text-tie">{(c.error ?? v.error ?? d.error)?.message}</p>}
    {(v.data || d.data) && <p className="mt-2 font-mono text-xs">{d.data?.detail ?? v.data?.detail}</p>}
    {q.data?.connected && q.data.unmatched.length > 0 && <p className="mt-2 break-words font-mono text-xs text-ink-muted">Unmatched capabilities: {q.data.unmatched.join(", ")}</p>}
  </section>;
}