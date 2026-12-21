import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { getMyNotificationEmail, sendMyTestEmail } from "@/lib/mail.functions";
import { AgentWindow } from "@/components/AgentWindow";
import { TempPortrait } from "@/components/TempPortrait";
import { DESK_TITLE, RANK_TITLE } from "@/domain/events";
import { foldCareer } from "@/domain/career";
import { foldRoster } from "@/domain/roster";
import { padTokenId } from "@/domain/token";
import { SESSION_NOTICE, useLedger } from "@/lib/ledger";
import { useAuth } from "@/lib/auth";
import { walletOfUser } from "@/domain/wallet-auth";
import { TEMP_EXPLORER } from "@/domain/chain";
import { stampUtc } from "@/components/EmploymentRecordTable";
import { PushNotifications } from "@/components/PushNotifications";
import { NotificationPrefs } from "@/components/NotificationPrefs";

export const Route = createFileRoute("/_authenticated/profile")({
  head: () => ({
    meta: [
      { title: "Your account: TEMP Agency" },
      {
        name: "description",
        content:
          "Your roster, your wallet state, and the standing mandates your TEMPs are working.",
      },
      { property: "og:title", content: "Your account: TEMP Agency" },
      {
        property: "og:description",
        content: "The holder's own view: roster, wallet and mandates.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: ProfilePage,
});

function ProfilePage() {
  const readEmail = useServerFn(getMyNotificationEmail);
  const testEmail = useServerFn(sendMyTestEmail);
  const email = useQuery({ queryKey: ["my-notification-email"], queryFn: () => readEmail() });
  const [testStatus, setTestStatus] = useState("");
  const [sending, setSending] = useState(false);
  const { events, appendedCount } = useLedger();
  const wallet = walletOfUser(useAuth().user);

  const roster = useMemo(
    () =>
      foldRoster(events).map((entry) => ({
        entry,
        career: foldCareer(entry.tempId, events),
      })),
    [events],
  );

  const mandates = roster.flatMap(({ entry, career }) =>
    career.openAssignments.map((a) => ({ tempId: entry.tempId, assignment: a })),
  );

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <h1 className="text-2xl">Your account</h1>
      <p className="mt-2 max-w-3xl text-sm">
        This is the holder's page: who you employ, what you have signed with, and what mandates you
        have set. No profit or loss figure appears here: money lives on{" "}
        <Link to="/performance" className="underline">
          Performance
        </Link>
        .
      </p>

      <section className="mt-5 border-2 border-line bg-line">
        <div className="grid grid-cols-1 gap-[2px] md:grid-cols-3">
          <div className="bg-paper p-4">
            <div className="stencil text-ink-muted">Wallet</div>
            {wallet ? (
              <>
                <a
                  href={`${TEMP_EXPLORER}/address/${wallet}`}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 block break-all font-mono text-sm underline"
                >
                  {wallet}
                </a>
                <p className="mt-1 text-sm text-ink-muted">
                  Signed in with this wallet. Your TEMPs are read from it on-chain:{" "}
                  <Link to="/hire" className="underline">
                    see and hire them
                  </Link>
                  . The app holds no key and cannot move anything from it.
                </p>
              </>
            ) : (
              <div className="mt-2 font-mono text-sm">No wallet is signed in.</div>
            )}
          </div>
          <div className="bg-paper p-4">
            <div className="stencil text-ink-muted">The book</div>
            <div className="mt-2 font-mono text-sm uppercase">live</div>
            <p className="mt-1 text-sm text-ink-muted">
              There is one book: your own. Prices come from Polymarket and Coinbase at the moment
              they are read, and nothing here is seeded.
            </p>
          </div>
          <div className="bg-paper p-4">
            <div className="stencil text-ink-muted">Roster</div>
            <div className="mt-2 font-mono text-sm">{roster.length} TEMPs employed</div>
            <p className="mt-1 text-sm text-ink-muted">
              Only TEMPs your signed-in wallet holds can be hired: ownership is read from the
              contract with ‘ownerOf’.
            </p>
          </div>
        </div>
      </section>

      <section className="mt-6 border-t-2 border-line pt-4">
        <h2 className="text-xl">Notification email</h2>
        <p className="mt-2 break-all font-mono text-sm">{email.data ?? "No notification email on file"}</p>
        <Button type="button" variant="outline" disabled={sending || !email.data} className="mt-3 min-h-11 rounded-none border-2" onClick={async () => { setSending(true); setTestStatus(""); try { const r = await testEmail(); setTestStatus(`Accepted by Resend (id ${r.id}) — check your inbox and spam folder`); } catch (e) { setTestStatus(e instanceof Error ? e.message : "The test email failed."); } finally { setSending(false); } }}>Send me a test email</Button>
        {testStatus && <p role="status" className="mt-2 break-all font-mono text-sm">{testStatus}</p>}
      </section>

      <NotificationPrefs />
      <PushNotifications />

      <p className="mt-3 font-mono text-xs text-ink-faint">
        {appendedCount} event{appendedCount === 1 ? "" : "s"} appended this session.{" "}
        {SESSION_NOTICE}
      </p>

      <section className="mt-8">
        <h2 className="text-xl">Who you employ</h2>
        <AgentWindow ids={roster.map(({ entry }) => entry.tempId)} label="Who you employ" className="mt-3">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {roster.map(({ entry, career }) => (
            <div key={entry.tempId} data-agent-id={entry.tempId} tabIndex={-1} className="panel p-3">
              <Link to="/temps/$id" params={{ id: String(entry.tempId) }} className="block">
                <TempPortrait tokenId={entry.tempId} />
                <div className="mt-3 flex items-baseline justify-between">
                  <h3 className="text-base underline">{RANK_TITLE[career.rank]}</h3>
                  <span className="font-mono text-sm text-ink-muted">
                    {padTokenId(entry.tempId)}
                  </span>
                </div>
              </Link>
              <div className="mt-1 font-mono text-xs">
                {career.onShift ? (
                  <span className="text-on">
                    on shift at {DESK_TITLE[career.currentDesk ?? "research"]}
                  </span>
                ) : (
                  <span className="text-ink-muted">off shift</span>
                )}
              </div>
              <div className="mt-2 font-mono text-[11px] text-ink-muted">
                {career.xp} xp · {career.unitsOfWork} units · {career.sealedAssignments.length}{" "}
                sealed
              </div>
              <div className="mt-1 font-mono text-[11px] text-ink-faint">
                {entry.hiredAt === null
                  ? "seeded with the demo record"
                  : `hired ${stampUtc(entry.hiredAt)}`}
              </div>
            </div>
          ))}
          <Link
            to="/hire"
            className="flex min-h-[14rem] items-center justify-center border-2 border-dashed border-line p-3 font-display text-base font-bold uppercase tracking-tight text-ink-muted"
          >
            + Hire a TEMP
          </Link>
        </div>
        </AgentWindow>
      </section>

      <section className="mt-8">
        <h2 className="text-xl">Standing mandates you have set</h2>
        {mandates.length === 0 ? (
          <p className="mt-2 text-sm text-ink-muted">
            No open assignment. Give one on{" "}
            <Link to="/jobs" className="underline">
              the job board
            </Link>
            .
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto border-2 border-line bg-paper">
            <table className="w-full min-w-[44rem] border-collapse text-left">
              <caption className="sr-only">Open assignments and their mandate ceilings.</caption>
              <thead>
                <tr className="border-b-2 border-line">
                  {[
                    "TEMP",
                    "Assignment",
                    "Desk",
                    "Decisions",
                    "Drawdown ceiling",
                    "Turnover ceiling",
                  ].map((h) => (
                    <th key={h} scope="col" className="stencil px-3 py-2 text-ink-muted">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {mandates.map(({ tempId, assignment }) => (
                  <tr key={assignment.assignmentId} className="border-b-2 border-line-soft">
                    <td className="px-3 py-2 font-mono text-xs">{padTokenId(tempId)}</td>
                    <td className="px-3 py-2 text-sm">{assignment.title}</td>
                    <td className="px-3 py-2 font-mono text-xs">{DESK_TITLE[assignment.desk]}</td>
                    <td className="px-3 py-2 font-mono text-xs tabular-nums">
                      {assignment.decisionsRequired}
                    </td>
                    <td className="px-3 py-2 font-mono text-xs tabular-nums">
                      {assignment.mandateDrawdownBps}bp
                    </td>
                    <td className="px-3 py-2 font-mono text-xs tabular-nums">
                      {assignment.mandateTurnoverTurns} turns
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
