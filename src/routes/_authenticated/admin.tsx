import { useRef, useState } from "react";
import { KnowledgeBaseAdmin } from "@/components/KnowledgeBaseAdmin";
import { MuseQcAdmin } from "@/components/MuseQcAdmin";
import { StrategyReportsAdmin } from "@/components/StrategyReportsAdmin";
import { V14ResearchAdmin } from "@/components/V14ResearchAdmin";
import { AiModelPanel } from "@/components/AiModelPanel";
import { Benchmark72hPanel } from "@/components/Benchmark72hPanel";
import { PromotionBenchmarkPanel } from "@/components/PromotionBenchmarkPanel";
import { AdminCategoryHealth } from "@/components/CategoryHealthPanel";
import { SizingDryRun } from "@/components/SizingDryRun";
import { VenueRulesTable } from "@/components/VenueRulesTable";
import { VenueChip } from "@/components/VenueSurface";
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
  listStaff,
  adminAdvanceFlag,
  adminFlagLog,
  pauseUserDesk,
  revokeStaffRole,
  sendFounderTestEmail,
  setKillSwitch,
} from "@/lib/admin.functions";
import { useConfirm } from "@/components/ConfirmDialog";
import { checkControl, shortWallet, type ControlField } from "@/domain/admin";
import { PersonaGrowthPanel } from "@/components/PersonaGrowthPanel";
import { RuleBooksAdmin } from "@/components/RuleBooksAdmin";
import { SeniorScorecardExample } from "@/components/SeniorScorecardExample";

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

type Tab = "overview" | "users" | "health" | "controls" | "audit" | "venue rules" | "category health" | "Think Tank" | "72h benchmark" | "promotion benchmark" | "persona benchmarks" | "flag log" | "knowledge base" | "Strategy Reports" | "Muse QC" | "scorecard" | "Rule Books";

function FlagLog({ canWrite }: { canWrite: boolean }) {
  const list = useServerFn(adminFlagLog);
  const advance = useServerFn(adminAdvanceFlag);
  const qc = useQueryClient();
  const flags = useQuery({ queryKey: ["admin-flag-log"], queryFn: () => list() });
  const save = useMutation({
    mutationFn: (input: { id: string; to: string }) => advance({ data: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-flag-log"] }),
  });
  if (flags.isLoading) return <p className="font-mono text-xs text-ink-muted">Reading the flag log.</p>;
  if (flags.isError) return <p className="font-mono text-xs">The flag log could not be read.</p>;
  return (
    <section>
      <h2 className="text-xl">Senior-trader flags</h2>
      <p className="mt-1 max-w-3xl text-sm text-ink-muted">Staff only. A flag does not pause a strategy and is not shown to holders.</p>
      <ul className="mt-4 space-y-3">
        {(flags.data ?? []).map((flag) => (
          <li key={flag.id} className="border-2 border-line bg-bg-raised p-3">
            <p className="font-mono text-xs">{flag.flagDate} · {flag.severity} · {flag.status} · re-checks {flag.recheckFails}</p>
            <p className="mt-1 text-sm">{flag.strategy}</p>
            <p className="font-mono text-xs text-ink-muted">{flag.venue} · {flag.area}</p>
            <p className="mt-2 text-sm">{flag.notes}</p>
            {canWrite && (
              <div className="mt-2 flex flex-wrap gap-2">
                {(["sent_to_researcher", "revised", "passed", "failed_recheck", "retired"] as const).map((to) => (
                  <button key={to} type="button" className="stencil border-2 border-line bg-paper px-2 py-1 text-xs" onClick={() => save.mutate({ id: flag.id, to })}>
                    {to.replaceAll("_", " ")}
                  </button>
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>
      {(flags.data ?? []).length === 0 && <p className="mt-3 text-sm">No flags yet.</p>}
    </section>
  );
}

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
  const tabs: Tab[] = ["overview", "users", "health", "category health", "venue rules", "flag log", "Think Tank", ...(staff.role === "super_admin" ? (["knowledge base", "72h benchmark", "promotion benchmark", "persona benchmarks", "Strategy Reports", "Muse QC", "scorecard", "Rule Books", "controls"] as Tab[]) : []), ...(staff.role !== "support" ? (["audit"] as Tab[]) : [])];
  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <h1 className="text-[clamp(1.5rem,7vw,1.875rem)]">Admin</h1>
      {staff.role !== "support" && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Link to="/admin/risk-review" className="stencil inline-flex min-h-11 items-center border-2 border-line bg-paper px-3 py-2 text-xs">Risk settings & daily review</Link>
          <Link to="/admin/signals" className="stencil inline-flex min-h-11 items-center border-2 border-line bg-paper px-3 py-2 text-xs">OptiTrade AI, TradingView signals</Link>
        </div>
      )}
      <p className="mt-1 font-mono text-xs text-ink-muted">
        Signed in as {staff.role}. Read-only for holders' accounts: staff cannot place, approve or cancel trades, change strategies or move funds.
      </p>
      {staff.role !== "support" && <AiModelPanel />}
      <nav className="mt-4 flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button key={t} type="button" onClick={() => setTab(t)} className={`stencil border-2 border-line px-3 py-1 ${tab === t ? "bg-lime" : "bg-bg-raised"}`}>
            {t}
          </button>
        ))}
      </nav>
      <div className="mt-6">
        {tab === "overview" && <Overview />}
        {tab === "Think Tank" && <V14ResearchAdmin />}
        {tab === "users" && <Users />}
        {tab === "health" && <Health />}
        {tab === "venue rules" && (
          <>
            <VenueRulesTable venue={null} title="Venue rules" />
            <SizingDryRun />
          </>
        )}
        {tab === "category health" && <AdminCategoryHealth />}
        {tab === "knowledge base" && staff.role === "super_admin" && <KnowledgeBaseAdmin />}
        {tab === "Strategy Reports" && staff.role === "super_admin" && <StrategyReportsAdmin />}
        {tab === "Muse QC" && staff.role === "super_admin" && <MuseQcAdmin />}
        {tab === "scorecard" && staff.role === "super_admin" && <SeniorScorecardExample />}
        {tab === "Rule Books" && staff.role === "super_admin" && <RuleBooksAdmin />}
        {tab === "72h benchmark" && staff.role === "super_admin" && <Benchmark72hPanel />}
        {tab === "promotion benchmark" && staff.role === "super_admin" && <PromotionBenchmarkPanel />}
        {tab === "persona benchmarks" && staff.role === "super_admin" && <PersonaGrowthPanel />}
        {tab === "flag log" && <FlagLog canWrite={staff.role === "super_admin"} />}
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
                  <td className="p-2"><span className="flex flex-wrap gap-1">PM {u.venues.polymarket ? "yes" : "no"} · <VenueChip venue="kraken" /> {u.venues.kraken ? "yes" : "no"} · <VenueChip venue="robinhood" /> {u.venues.robinhood ? "yes" : "no"}</span></td>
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

type Outcome = { tone: "busy" | "ok" | "err"; text: string } | null;

function OutcomeLine({ o }: { o: Outcome }) {
  if (!o) return null;
  return (
    <p role="status" className="mt-2 break-words font-mono text-xs" style={o.tone === "err" ? { color: "var(--color-tie)" } : undefined}>
      {o.text}
    </p>
  );
}

function ReasonField({ value, onChange, error, inputRef, id }: { value: string; onChange: (v: string) => void; error: string | null; inputRef: React.RefObject<HTMLInputElement | null>; id: string }) {
  return (
    <label className="mt-2 block" htmlFor={id}>
      <span className="stencil">Reason (required, 3 to 300 characters)</span>
      <input
        id={id}
        ref={inputRef}
        value={value}
        maxLength={300}
        aria-invalid={error ? true : undefined}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full border-2 border-line bg-bg-raised px-2 py-2 font-mono text-base sm:text-xs"
      />
      {error && <span className="mt-1 block font-mono text-xs" style={{ color: "var(--color-tie)" }}>{error}</span>}
    </label>
  );
}

/** One control: its own reason, its own validation, its own result line. */
function useControl() {
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Partial<Record<ControlField, string>>>({});
  const [outcome, setOutcome] = useState<Outcome>(null);
  const [pending, setPending] = useState(false);
  const reasonRef = useRef<HTMLInputElement>(null);
  const walletRef = useRef<HTMLInputElement>(null);
  return { reason, setReason, errors, setErrors, outcome, setOutcome, pending, setPending, reasonRef, walletRef };
}
type Control = ReturnType<typeof useControl>;

function Controls() {
  const qc = useQueryClient();
  const overviewFn = useServerFn(adminOverview);
  const { data: ov } = useQuery({ queryKey: ["admin-overview"], queryFn: () => overviewFn() });
  const staffFn = useServerFn(listStaff);
  const staff = useQuery({ queryKey: ["admin-staff"], queryFn: () => staffFn() });
  const killFn = useServerFn(setKillSwitch);
  const pauseFn = useServerFn(pauseUserDesk);
  const grantFn = useServerFn(grantStaffRole);
  const revokeFn = useServerFn(revokeStaffRole);
  const [askConfirm, confirmNode] = useConfirm();
  const kill = useControl();
  const pause = useControl();
  const roles = useControl();
  const revokeRow = useControl();
  const [userId, setUserId] = useState("");
  const [wallet, setWallet] = useState("");
  const [role, setRole] = useState<"admin" | "support">("support");
  const [revoking, setRevoking] = useState<string | null>(null);
  const active = ov?.killSwitch.active === true;

  /** Validate, confirm in-app, send once, show the result beside the button. */
  async function act(
    c: Control,
    fields: { wallet?: string },
    confirm: { title: string; lines: string[]; label: string },
    busyText: string,
    send: () => Promise<{ ok?: boolean; detail?: string } | unknown>,
  ) {
    if (c.pending) return;
    const check = checkControl(fields.wallet === undefined ? { reason: c.reason } : { reason: c.reason, wallet: fields.wallet });
    if (check) {
      c.setErrors({ [check.field]: check.error });
      c.setOutcome(null);
      (check.field === "wallet" ? c.walletRef : c.reasonRef).current?.focus();
      return;
    }
    c.setErrors({});
    const yes = await askConfirm({ title: confirm.title, lines: [...confirm.lines, `Reason: ${c.reason.trim()}`], confirmLabel: confirm.label });
    if (!yes) return;
    c.setPending(true);
    c.setOutcome({ tone: "busy", text: busyText });
    try {
      const r = (await send()) as { ok?: boolean; detail?: string } | undefined;
      const ok = r?.ok !== false;
      c.setOutcome({ tone: ok ? "ok" : "err", text: r?.detail ?? "Done." });
      if (ok) {
        c.setReason("");
        void qc.invalidateQueries({ queryKey: ["admin-audit"] });
        void qc.invalidateQueries({ queryKey: ["admin-staff"] });
        void qc.invalidateQueries({ queryKey: ["admin-overview"] });
      }
    } catch (e) {
      c.setOutcome({ tone: "err", text: e instanceof Error ? e.message : "Failed." });
    } finally {
      c.setPending(false);
    }
  }

  const btn = "stencil min-h-11 border-2 border-line px-3 disabled:opacity-60";

  return (
    <div className="max-w-xl space-y-6">
      {confirmNode}
      <section className="border-2 border-line bg-bg-raised p-3">
        <h2 className="text-xl">Global kill switch</h2>
        <p className="font-mono text-xs">Currently {active ? "ON: live placement paused for everyone" : "off"}.</p>
        <ReasonField id="kill-reason" value={kill.reason} onChange={kill.setReason} error={kill.errors.reason ?? null} inputRef={kill.reasonRef} />
        <button
          type="button"
          disabled={kill.pending}
          className={`${btn} mt-2 bg-amber`}
          onClick={() =>
            act(kill, {}, { title: active ? "Resume live placement app-wide?" : "Pause ALL live order placement app-wide?", lines: ["Target: every account"], label: active ? "Turn off" : "Turn on" }, active ? "Turning off…" : "Turning on…", () =>
              killFn({ data: { active: !active, reason: kill.reason.trim(), confirmed: true } }).then((r) => ({ ok: true, detail: r.active ? "Kill switch is ON." : "Kill switch is off." })),
            )
          }
        >
          {kill.pending ? (active ? "Turning off…" : "Turning on…") : active ? "Turn off" : "Turn on"}
        </button>
        <OutcomeLine o={kill.outcome} />
      </section>
      <section className="border-2 border-line bg-bg-raised p-3">
        <h2 className="text-xl">Pause one holder's desk</h2>
        <input value={userId} onChange={(e) => setUserId(e.target.value)} placeholder="Account id (full)" className="mt-1 w-full border-2 border-line px-2 py-2 font-mono text-base sm:text-xs" />
        <ReasonField id="pause-reason" value={pause.reason} onChange={pause.setReason} error={pause.errors.reason ?? null} inputRef={pause.reasonRef} />
        <button
          type="button"
          disabled={pause.pending}
          className={`${btn} mt-2 bg-bg-sunk`}
          onClick={() => {
            if (!/^[0-9a-f-]{36}$/i.test(userId.trim())) {
              pause.setOutcome({ tone: "err", text: "Enter the full account id." });
              return;
            }
            void act(pause, {}, { title: "Pause this holder's desk?", lines: [`Account: ${userId.trim()}`], label: "Pause desk" }, "Pausing…", () =>
              pauseFn({ data: { userId: userId.trim(), reason: pause.reason.trim(), confirmed: true } }),
            );
          }}
        >
          {pause.pending ? "Pausing…" : "Pause desk"}
        </button>
        <OutcomeLine o={pause.outcome} />
      </section>
      <section className="border-2 border-line bg-bg-raised p-3">
        <h2 className="text-xl">Staff roles</h2>
        <p className="font-mono text-xs text-ink-muted">Admin or support only. Super admin cannot be granted or revoked here.</p>
        <label className="mt-2 block" htmlFor="role-wallet">
          <span className="stencil">Wallet address</span>
          <input
            id="role-wallet"
            ref={roles.walletRef}
            value={wallet}
            onChange={(e) => setWallet(e.target.value)}
            placeholder="0x..."
            aria-invalid={roles.errors.wallet ? true : undefined}
            className="mt-1 w-full border-2 border-line px-2 py-2 font-mono text-base sm:text-xs"
          />
          {roles.errors.wallet && <span className="mt-1 block font-mono text-xs" style={{ color: "var(--color-tie)" }}>{roles.errors.wallet}</span>}
        </label>
        <select value={role} onChange={(e) => setRole(e.target.value as "admin" | "support")} className="mt-2 min-h-11 border-2 border-line px-2 font-mono text-base sm:text-xs">
          <option value="support">support</option>
          <option value="admin">admin</option>
        </select>
        <ReasonField id="role-reason" value={roles.reason} onChange={roles.setReason} error={roles.errors.reason ?? null} inputRef={roles.reasonRef} />
        <div className="mt-2 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={roles.pending}
            className={`${btn} bg-lime`}
            onClick={() =>
              act(roles, { wallet }, { title: `Grant ${role}?`, lines: [`Wallet: ${wallet.trim()}`], label: "Grant" }, "Granting…", () =>
                grantFn({ data: { wallet: wallet.trim(), role, reason: roles.reason.trim(), confirmed: true } }),
              )
            }
          >
            {roles.pending ? "Working…" : "Grant"}
          </button>
          <button
            type="button"
            disabled={roles.pending}
            className={`${btn} bg-bg-sunk`}
            onClick={() =>
              act(roles, { wallet }, { title: `Revoke ${role}?`, lines: [`Wallet: ${wallet.trim()}`], label: "Revoke" }, "Revoking…", () =>
                revokeFn({ data: { wallet: wallet.trim(), role, reason: roles.reason.trim(), confirmed: true } }),
              )
            }
          >
            Revoke
          </button>
        </div>
        <OutcomeLine o={roles.outcome} />

        <h3 className="stencil mt-5">Current staff</h3>
        {staff.error ? <Err e={staff.error} /> : !staff.data ? <Loading /> : (
          <ul className="mt-2 divide-y divide-line-soft border-2 border-line">
            {staff.data.map((s) => {
              const key = `${s.wallet ?? "none"}:${s.role}`;
              return (
                <li key={key} className="p-2 font-mono text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="break-all">{s.wallet ? shortWallet(s.wallet) : "no linked wallet"}</span>
                    {s.wallet && (
                      <button type="button" className="min-h-11 underline" onClick={() => void navigator.clipboard.writeText(s.wallet!)}>copy</button>
                    )}
                    <span className="stencil border border-line px-1">{s.role}</span>
                  </div>
                  <div className="mt-1 text-ink-muted">
                    Granted by {s.grantedBy ? (s.grantedBy.startsWith("0x") ? shortWallet(s.grantedBy) : s.grantedBy) : "seed"} · {s.grantedAt ? s.grantedAt.slice(0, 16).replace("T", " ") : "at launch"}
                  </div>
                  {s.founder ? (
                    <p className="mt-1">super admin (founder): cannot be changed</p>
                  ) : s.wallet && (s.role === "admin" || s.role === "support") ? (
                    revoking === key ? (
                      <div>
                        <ReasonField id={`revoke-${key}`} value={revokeRow.reason} onChange={revokeRow.setReason} error={revokeRow.errors.reason ?? null} inputRef={revokeRow.reasonRef} />
                        <div className="mt-2 flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={revokeRow.pending}
                            className={`${btn} bg-bg-sunk`}
                            onClick={() =>
                              act(revokeRow, {}, { title: `Revoke ${s.role}?`, lines: [`Wallet: ${s.wallet}`], label: "Revoke" }, "Revoking…", () =>
                                revokeFn({ data: { wallet: s.wallet!, role: s.role, reason: revokeRow.reason.trim(), confirmed: true } }),
                              )
                            }
                          >
                            {revokeRow.pending ? "Revoking…" : "Confirm revoke"}
                          </button>
                          <button type="button" className={`${btn} bg-bg-raised`} onClick={() => { setRevoking(null); revokeRow.setErrors({}); }}>Cancel</button>
                        </div>
                        <OutcomeLine o={revokeRow.outcome} />
                      </div>
                    ) : (
                      <button type="button" className={`${btn} mt-1 bg-bg-sunk`} onClick={() => { setRevoking(key); revokeRow.setOutcome(null); revokeRow.setReason(""); }}>Revoke</button>
                    )
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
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
        <tbody>{rows.map((r, i) => <tr key={i} className="border-b border-line-soft">{r.map((c, j) => <td key={j} className="p-2 align-top">{head[j] === "Venue" ? <VenueChip venue={c.replace(/ \(paper\)$/, "")} /> : c}{head[j] === "Venue" && / \(paper\)$/.test(c) ? " (paper)" : null}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

const Loading = () => <p className="mt-3 font-mono text-xs text-ink-muted">Reading.</p>;
const Err = ({ e }: { e: unknown }) => <p className="mt-3 font-mono text-xs" style={{ color: "var(--color-tie)" }}>{e instanceof Error ? e.message : "Failed."}</p>;
