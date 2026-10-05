import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  adminAuditLog,
  adminHealth,
  adminOverview,
  adminUserDetail,
  adminUsers,
  getStaffStatus,
  grantStaffRole,
  pauseUserDesk,
  revokeStaffRole,
  sendFounderTestEmail,
  setKillSwitch,
} from "@/lib/admin.functions";

export const Route = createFileRoute("/_authenticated/admin")({
  head: () => ({
    meta: [
      { title: "Not found: TEMP Agency" },
      { name: "description", content: "TEMP Agency." },
      { name: "robots", content: "noindex" },
      { property: "og:title", content: "TEMP Agency" },
      { property: "og:description", content: "TEMP Agency." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AdminPage,
});

type Tab = "overview" | "users" | "health" | "controls" | "audit";

function NotFoundLike() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-16">
      <h1 className="text-[clamp(1.5rem,7vw,1.875rem)]">Not found</h1>
      <p className="mt-2 text-sm text-ink-muted">There is nothing at this address.</p>
      <Link to="/" className="stencil mt-4 inline-block border-2 border-line bg-bg-raised px-3 py-2">Go home</Link>
    </main>
  );
}

function AdminPage() {
  const statusFn = useServerFn(getStaffStatus);
  const { data: staff, isLoading } = useQuery({ queryKey: ["staff-status-page"], queryFn: () => statusFn() });
  const [tab, setTab] = useState<Tab>("overview");
  if (isLoading) return <main className="mx-auto max-w-6xl px-4 py-6 font-mono text-xs text-ink-muted">Reading.</main>;
  if (!staff?.isStaff) return <NotFoundLike />;
  const tabs: Tab[] = ["overview", "users", "health", ...(staff.role === "super_admin" ? (["controls"] as Tab[]) : []), ...(staff.role !== "support" ? (["audit"] as Tab[]) : [])];
  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <h1 className="text-[clamp(1.5rem,7vw,1.875rem)]">Admin</h1>
      <p className="mt-1 font-mono text-xs text-ink-muted">
        Signed in as {staff.role}. Read-only for holders' accounts: staff cannot place, approve or cancel trades, change strategies or move funds.
      </p>
      <nav className="mt-4 flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button key={t} type="button" onClick={() => setTab(t)} className={`stencil border-2 border-line px-3 py-1 ${tab === t ? "bg-lime" : "bg-bg-raised"}`}>
            {t}
          </button>
        ))}
      </nav>
      <div className="mt-6">
        {tab === "overview" && <Overview />}
        {tab === "users" && <Users />}
        {tab === "health" && <Health />}
        {tab === "controls" && <Controls />}
        {tab === "audit" && <Audit />}
      </div>
    </main>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="border-2 border-line bg-bg-raised p-3">
      <div className="stencil text-ink-muted">{label}</div>
      <div className="mt-1 font-mono text-xl">{value}</div>
    </div>
  );
}

function Overview() {
  const fn = useServerFn(adminOverview);
  const { data, error } = useQuery({ queryKey: ["admin-overview"], queryFn: () => fn(), refetchInterval: 60_000 });
  if (error) return <Err e={error} />;
  if (!data) return <Loading />;
  return (
    <div className="space-y-6">
      {data.killSwitch.active && <p className="border-2 border-line bg-amber p-2 font-mono text-xs">Global kill switch is ON: {data.killSwitch.reason}</p>}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Accounts" value={data.accounts} />
        <Stat label="Linked wallets" value={data.linkedWallets} />
        <Stat label="Holders with TEMPs hired" value={data.holdersWithTemps} />
        <Stat label="TEMPs on shift" value={data.tempsOnShift} />
        <Stat label="Desks running" value={data.desksRunning} />
        <Stat label="Live enabled" value={data.liveEnabled} />
        <Stat label="Automatic on" value={data.automatic} />
        <Stat label="Help Desk messages today" value={data.helpDeskToday} />
        <Stat label="Risk reviews today" value={data.riskReviewsToday} />
        <Stat label="AI errors today" value={data.aiErrorsToday} />
      </div>
      <section>
        <h2 className="text-xl">Proposals today (UTC)</h2>
        <p className="mt-2 font-mono text-xs">
          {Object.keys(data.proposalsToday).length === 0 ? "None." : Object.entries(data.proposalsToday).map(([k, v]) => `${k}: ${v}`).join(" · ")}
        </p>
      </section>
      <section>
        <h2 className="text-xl">Fills today (UTC)</h2>
        {data.fillsToday.length === 0 ? <p className="mt-2 font-mono text-xs">None.</p> : (
          <Table head={["Venue", "Fills", "Volume"]} rows={data.fillsToday.map((f) => [f.venue, String(f.count), `$${f.volumeUsd.toFixed(2)}`])} />
        )}
      </section>
    </div>
  );
}

function Users() {
  const fn = useServerFn(adminUsers);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const { data, error, isFetching } = useQuery({ queryKey: ["admin-users", q], queryFn: () => fn({ data: { q } }) });
  return (
    <div>
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search by wallet or account id"
        className="w-full max-w-md border-2 border-line bg-bg-raised px-2 py-1 font-mono text-xs"
      />
      {error ? <Err e={error} /> : !data ? <Loading /> : (
        <div className="mt-3 overflow-x-auto border-2 border-line bg-bg-raised">
          <table className="stack-sm w-full sm:min-w-[900px] font-mono text-xs">
            <thead>
              <tr className="border-b-2 border-line text-left text-ink-muted">
                {["Account", "Wallet", "Email", "TEMPs", "State", "Live", "Auto", "Market", "Venues", "Last activity"].map((h) => <th key={h} className="p-2 font-normal">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {data.map((u) => (
                <tr key={u.id} className="cursor-pointer border-b border-line-soft hover:bg-bg-sunk" onClick={() => setOpen(u.id)}>
                  <td className="p-2">{u.id.slice(0, 8)}</td>
                  <td className="p-2">
                    {u.walletShort ?? "none"}
                    {u.wallet && (
                      <button type="button" className="ml-1 underline" onClick={(e) => { e.stopPropagation(); void navigator.clipboard.writeText(u.wallet!); }}>copy</button>
                    )}
                  </td>
                  <td className="p-2">{u.email || "none"}</td>
                  <td className="p-2">{u.tempsHeld === null ? "unknown" : u.tempsHeld}</td>
                  <td className="p-2">{u.tradingState}</td>
                  <td className="p-2">{u.liveEnabled ? "yes" : "no"}</td>
                  <td className="p-2">{u.automatic ? "yes" : "no"}</td>
                  <td className="p-2">{u.market}</td>
                  <td className="p-2">PM {u.venues.polymarket ? "yes" : "no"} · KR {u.venues.kraken ? "yes" : "no"} · RH {u.venues.robinhood ? "yes" : "no"}</td>
                  <td className="p-2">{u.lastActivity ? new Date(u.lastActivity).toISOString().slice(0, 16).replace("T", " ") : "none"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {isFetching && <p className="p-2 text-ink-muted">Reading.</p>}
        </div>
      )}
      {open && <UserDetail userId={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function UserDetail({ userId, onClose }: { userId: string; onClose: () => void }) {
  const fn = useServerFn(adminUserDetail);
  const { data, error } = useQuery({ queryKey: ["admin-user", userId], queryFn: () => fn({ data: { userId } }), staleTime: Infinity });
  return (
    <section className="mt-6 border-2 border-line bg-bg-raised p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-xl">Account {userId.slice(0, 8)} (read-only)</h2>
        <button type="button" onClick={onClose} className="stencil">Close</button>
      </div>
      {error ? <Err e={error} /> : !data ? <Loading /> : (
        <div className="space-y-4">
          <h3 className="stencil mt-3">Assignments</h3>
          <Table head={["TEMP", "Desk", "Venue", "Active", "Since"]} rows={data.assignments.map((a) => [String(a.tempId), a.job, a.venue, a.active ? "yes" : "no", a.createdAt.slice(0, 16)])} />
          <h3 className="stencil">Recent proposals</h3>
          <Table head={["When", "TEMP", "Venue", "Mode", "State", "Order", "Refusal"]} rows={data.proposals.map((p) => [p.createdAt.slice(0, 16), String(p.tempId), p.venue, p.mode, p.state, `${p.size} ${p.pair ?? ""} @ ${p.limitCents}`, p.error ?? ""])} />
          <h3 className="stencil">Recent fills</h3>
          <Table head={["When", "TEMP", "Venue", "Mode", "Side", "Size", "USD"]} rows={data.fills.map((f) => [f.at.slice(0, 16), String(f.tempId), f.venue, f.mode, f.side, `${f.size} ${f.symbol}`, f.notionalUsd.toFixed(2)])} />
          <h3 className="stencil">Recent desk runs</h3>
          <Table head={["When", "TEMP", "Outcome"]} rows={data.deskRuns.map((r) => [r.at.slice(0, 16), String(r.tempId), r.note])} />
        </div>
      )}
    </section>
  );
}

function Health() {
  const fn = useServerFn(adminHealth);
  const sendTest = useServerFn(sendFounderTestEmail);
  const [testStatus, setTestStatus] = useState("");
  const [sending, setSending] = useState(false);
  const { data, error } = useQuery({ queryKey: ["admin-health"], queryFn: () => fn(), refetchInterval: 60_000 });
  if (error) return <Err e={error} />;
  if (!data) return <Loading />;
  return (
    <div className="space-y-6">
      {data.sender && <section className="border-b-2 border-line pb-4"><h2 className="text-xl">Email sender</h2><p className="font-mono text-sm">API key set: {data.sender.keyConfigured ? "yes" : "no"} · From domain: {data.sender.fromDomain ?? "not configured"}</p><button type="button" disabled={sending} className="stencil mt-3 min-h-11 border-2 border-line bg-paper px-3" onClick={async () => { setSending(true); try { const r = await sendTest(); setTestStatus(`Accepted by Resend (id ${r.id}) — check your inbox and spam folder`); } catch (e) { setTestStatus(e instanceof Error ? e.message : "Test email failed."); } finally { setSending(false); } }}>Send founder test email</button>{testStatus && <p role="status" className="mt-2 break-all font-mono text-sm">{testStatus}</p>}</section>}
      <h2 className="text-xl">Jobs and upstream reads (last 24h)</h2>
      <Table head={["Source", "Last run", "Last status", "Detail", "Failures", "Total"]} rows={data.sources.map((s) => [s.source, s.lastAt ? s.lastAt.slice(0, 16) : "never recorded", s.lastOk === null ? "-" : s.lastOk ? "ok" : "failed", s.lastDetail, String(s.failures24h), String(s.total24h)])} />
      <h2 className="text-xl">Live venue orders (last 24h)</h2>
      <Table head={["Venue", "Failed or unknown", "Lockouts / rate limits", "Total"]} rows={data.venues.map((v) => [v.venue, String(v.failed24h), String(v.lockouts24h), String(v.total24h)])} />
      <h2 className="text-xl">Recent errors</h2>
      <Table head={["When", "Source", "Detail"]} rows={data.recentErrors.map((e) => [e.at.slice(0, 16), e.source, e.detail])} />
    </div>
  );
}

function Controls() {
  const qc = useQueryClient();
  const overviewFn = useServerFn(adminOverview);
  const { data: ov } = useQuery({ queryKey: ["admin-overview"], queryFn: () => overviewFn() });
  const killFn = useServerFn(setKillSwitch);
  const pauseFn = useServerFn(pauseUserDesk);
  const grantFn = useServerFn(grantStaffRole);
  const revokeFn = useServerFn(revokeStaffRole);
  const [reason, setReason] = useState("");
  const [userId, setUserId] = useState("");
  const [wallet, setWallet] = useState("");
  const [role, setRole] = useState<"admin" | "support">("support");
  const [note, setNote] = useState("");

  const run = useMutation({
    mutationFn: async (action: () => Promise<{ detail?: string } | unknown>) => action(),
    onSuccess: (r) => {
      setNote((r as { detail?: string })?.detail ?? "Done.");
      void qc.invalidateQueries();
    },
    onError: (e) => setNote(e instanceof Error ? e.message : "Failed."),
  });
  const confirmed = (what: string) => reason.trim().length >= 3 && window.confirm(`${what}\n\nReason: ${reason}`);
  const active = ov?.killSwitch.active === true;

  return (
    <div className="max-w-xl space-y-6">
      <label className="block">
        <span className="stencil">Reason (required for every control)</span>
        <input value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1 w-full border-2 border-line bg-bg-raised px-2 py-1 font-mono text-xs" />
      </label>
      <section className="border-2 border-line bg-bg-raised p-3">
        <h2 className="text-xl">Global kill switch</h2>
        <p className="font-mono text-xs">Currently {active ? "ON: live placement paused for everyone" : "off"}.</p>
        <button
          type="button"
          className="stencil mt-2 border-2 border-line bg-amber px-3 py-1"
          onClick={() => confirmed(active ? "Resume live placement app-wide?" : "Pause ALL live order placement app-wide?") && run.mutate(() => killFn({ data: { active: !active, reason, confirmed: true } }))}
        >
          {active ? "Turn off" : "Turn on"}
        </button>
      </section>
      <section className="border-2 border-line bg-bg-raised p-3">
        <h2 className="text-xl">Pause one holder's desk</h2>
        <input value={userId} onChange={(e) => setUserId(e.target.value)} placeholder="Account id (full)" className="mt-1 w-full border-2 border-line px-2 py-1 font-mono text-xs" />
        <button type="button" className="stencil mt-2 border-2 border-line bg-bg-sunk px-3 py-1" onClick={() => confirmed(`Pause the desk for ${userId}?`) && run.mutate(() => pauseFn({ data: { userId: userId.trim(), reason, confirmed: true } }))}>
          Pause desk
        </button>
      </section>
      <section className="border-2 border-line bg-bg-raised p-3">
        <h2 className="text-xl">Staff roles</h2>
        <p className="font-mono text-xs text-ink-muted">Admin or support only. Super admin cannot be granted or revoked here.</p>
        <input value={wallet} onChange={(e) => setWallet(e.target.value)} placeholder="Wallet address 0x..." className="mt-1 w-full border-2 border-line px-2 py-1 font-mono text-xs" />
        <select value={role} onChange={(e) => setRole(e.target.value as "admin" | "support")} className="mt-2 border-2 border-line px-2 py-1 font-mono text-xs">
          <option value="support">support</option>
          <option value="admin">admin</option>
        </select>
        <div className="mt-2 flex gap-2">
          <button type="button" className="stencil border-2 border-line bg-lime px-3 py-1" onClick={() => confirmed(`Grant ${role} to ${wallet}?`) && run.mutate(() => grantFn({ data: { wallet, role, reason, confirmed: true } }))}>Grant</button>
          <button type="button" className="stencil border-2 border-line bg-bg-sunk px-3 py-1" onClick={() => confirmed(`Revoke ${role} from ${wallet}?`) && run.mutate(() => revokeFn({ data: { wallet, role, reason, confirmed: true } }))}>Revoke</button>
        </div>
      </section>
      {note && <p className="font-mono text-xs">{note}</p>}
    </div>
  );
}

function Audit() {
  const fn = useServerFn(adminAuditLog);
  const { data, error } = useQuery({ queryKey: ["admin-audit"], queryFn: () => fn() });
  if (error) return <Err e={error} />;
  if (!data) return <Loading />;
  return <Table head={["When", "Actor", "Action", "Target", "Reason"]} rows={data.map((a) => [a.at.slice(0, 19), a.actor.slice(0, 8), a.action, a.target ?? "", a.reason ?? ""])} />;
}

function Table({ head, rows }: { head: string[]; rows: string[][] }) {
  if (rows.length === 0) return <p className="mt-2 font-mono text-xs">None on the record.</p>;
  return (
    <div className="mt-2 overflow-x-auto border-2 border-line bg-bg-raised">
      <table className="w-full font-mono text-xs">
        <thead><tr className="border-b-2 border-line text-left text-ink-muted">{head.map((h) => <th key={h} className="p-2 font-normal">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i} className="border-b border-line-soft">{r.map((c, j) => <td key={j} className="p-2 align-top">{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

const Loading = () => <p className="mt-3 font-mono text-xs text-ink-muted">Reading.</p>;
const Err = ({ e }: { e: unknown }) => <p className="mt-3 font-mono text-xs" style={{ color: "var(--color-tie)" }}>{e instanceof Error ? e.message : "Failed."}</p>;
