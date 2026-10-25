import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";

import { readNotificationPrefs, saveNotificationPrefs } from "@/lib/notifications.functions";

type Prefs = { proposalsEmail: boolean; proposalsPush: boolean; showFloatingButton: boolean };

/** Where notifications go: the floating button and the channels proposals use. Saved on the server. */
export function NotificationPrefs() {
  const read = useServerFn(readNotificationPrefs);
  const save = useServerFn(saveNotificationPrefs);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["notification-prefs"], queryFn: () => read() });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const change = async (patch: Partial<Prefs>) => {
    if (!q.data) return;
    const next = { ...q.data, ...patch };
    setBusy(true);
    setMsg(null);
    try {
      await save({ data: next });
      qc.setQueryData(["notification-prefs"], next);
      void qc.invalidateQueries({ queryKey: ["notifications-unread"] });
      setMsg({ ok: true, text: "Saved." });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "The setting could not be saved." });
    } finally {
      setBusy(false);
    }
  };

  const row = (key: keyof Prefs, label: string, note: string) => (
    <label className="mt-3 flex min-h-11 items-start gap-3 font-mono text-sm">
      <input type="checkbox" className="mt-0.5 size-6 shrink-0" checked={q.data?.[key] ?? false} disabled={busy || !q.data} onChange={(e) => void change({ [key]: e.target.checked })} />
      <span>
        {label}
        <span className="block text-xs text-ink-muted">{note}</span>
      </span>
    </label>
  );

  return (
    <section className="mt-6 border-t-2 border-line pt-4" aria-labelledby="notif-prefs-h">
      <h2 id="notif-prefs-h" className="text-xl">Notifications</h2>
      {q.isLoading && <p className="mt-2 font-mono text-xs text-ink-muted">Reading.</p>}
      {q.error && <p className="mt-2 font-mono text-xs text-tie">{q.error instanceof Error ? q.error.message : "The settings could not be read."}</p>}
      {row("showFloatingButton", "Show floating notifications button", "A round button opposite the Help button, shown only while something is unread: green paper, yellow live, orange live severe, red critical (red pulses unless your device asks for reduced motion).")}
      <p className="mt-4 stencil text-ink-muted">Proposals go to</p>
      <p className="mt-1 font-mono text-xs">In the app: always (My Desk and the notifications button).</p>
      {row("proposalsEmail", "Email", "Sent to your approval email when it is verified and Automatic is off.")}
      {row("proposalsPush", "Push to my phone", "Reaches phones where phone notifications are switched on below.")}
      {msg && <p role="status" className={`mt-2 font-mono text-xs ${msg.ok ? "" : "border-2 border-tie p-2"}`}>{msg.text}</p>}
    </section>
  );
}
