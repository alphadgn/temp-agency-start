import { useEffect, useMemo, useRef, useState, type Ref } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { Bell } from "lucide-react";

import { MARKET_ALERT_DEGREES, SEVERITY_LABEL, SEVERITY_ORDER, badgeAnchors, unreadBadges, type Severity } from "@/domain/notifications";
import { markNotificationsRead, readNotifications, type FeedItem } from "@/lib/notifications.functions";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";

const FILL: Record<Severity, string> = {
  critical: "bg-sev-critical text-paper",
  live_severe: "bg-sev-severe text-ink",
  live_low: "bg-sev-low text-ink",
  paper: "bg-sev-paper text-paper",
  market: "bg-sev-market text-paper",
};

/** Center of a badge on the circle's edge. 0° is 12 o'clock, clockwise. */
function rimStyle(degrees: number): { left: string; top: string } {
  const rad = ((degrees - 90) * Math.PI) / 180;
  const x = Math.cos(rad) * 50;
  const y = Math.sin(rad) * 50;
  return { left: `calc(50% + ${x}%)`, top: `calc(50% + ${y}%)` };
}

/** The button itself. The face stays light tan; counts and the market alert sit on the rim. */
export function NotificationButton({
  badges,
  marketAlert,
  label,
  expanded,
  buttonRef,
  onClick,
}: {
  badges: readonly { severity: Severity; count: number }[];
  marketAlert: boolean;
  label: string;
  expanded?: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
  onClick?: () => void;
}) {
  const top = badges[0]?.severity ?? null;
  const anchors = badgeAnchors(badges.length, marketAlert);
  return (
    <button
      ref={buttonRef}
      type="button"
      aria-haspopup="dialog"
      aria-expanded={expanded ?? false}
      aria-label={label}
      title="Notifications"
      onClick={onClick}
      className={cn(
        "hard relative grid size-[52px] place-items-center rounded-full border-2 border-line sm:size-[60px]",
        "bg-[var(--notify-face)] text-[var(--notify-ink)]",
        top === "critical" && "sev-pulse",
      )}
    >
      <Bell aria-hidden className="size-6" strokeWidth={2.25} />
      {badges.map((b, i) => {
        const at = rimStyle(anchors[i] ?? 0);
        return (
          <span
            key={b.severity}
            aria-hidden="true"
            className={cn(
              "absolute grid h-[18px] min-w-[18px] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-line px-0.5 font-mono text-[9px] font-bold leading-none",
              FILL[b.severity],
            )}
            style={at}
          >
            {b.count > 9 ? "9+" : b.count}
          </span>
        );
      })}
      {marketAlert && (
        <span
          aria-hidden="true"
          title="Market update"
          className="absolute grid size-5 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-line bg-sev-market font-mono text-[11px] font-bold leading-none text-paper"
          style={rimStyle(MARKET_ALERT_DEGREES)}
        >
          ↻
        </span>
      )}
    </button>
  );
}
const KEY = ["notifications-unread"] as const;

/**
 * The floating notifications button: same size as the Help button, on the
 * opposite side, shown only while something is unread. The face is light tan.
 * Each unread level is a numbered bubble on the rim. A market update keeps
 * its orange mark on the rim. Critical still pulses. Red is not the face.
 */
export function FloatingNotifications() {
  const { user, ready } = useAuth();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const read = useServerFn(readNotifications);
  const mark = useServerFn(markNotificationsRead);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: () => read(), enabled: ready && !!user, refetchInterval: 30_000, refetchOnWindowFocus: true });
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const unread = q.data?.unread ?? [];
  const badges = useMemo(() => unreadBadges(unread.map((u) => ({ severity: u.severity, read: false }))), [unread]);
  const top = badges[0]?.severity ?? null;

  useEffect(() => {
    if (unread.length === 0) setOpen(false);
  }, [unread.length]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!panelRef.current?.contains(t) && !buttonRef.current?.contains(t)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    panelRef.current?.querySelector<HTMLElement>("button, a")?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  if (!mounted || !user || !q.data?.showButton || unread.length === 0 || top === null) return null;

  const markRead = async (ids: string[] | null) => {
    qc.setQueryData(KEY, (old: typeof q.data) => (old ? { ...old, unread: ids === null ? [] : old.unread.filter((u) => !ids.includes(u.id)) } : old));
    try {
      await mark({ data: { ids } });
    } finally {
      void qc.invalidateQueries({ queryKey: KEY });
    }
  };
  const openItem = async (item: FeedItem) => {
    await markRead([item.id]);
    if (item.link) window.location.assign(item.link);
  };
  const summary = badges.map((b) => `${b.count} ${SEVERITY_LABEL[b.severity].toLowerCase()}`).join(", ");

  return createPortal(
    <>
      <div className="fixed bottom-[calc(16px+env(safe-area-inset-bottom))] left-4 z-[60] sm:left-6">
        <NotificationButton
          buttonRef={buttonRef}
          badges={badges}
          marketAlert={unread.some((u) => u.severity === "market" || u.kind === "risk_review")}
          label={`Notifications: ${summary} unread`}
          expanded={open}
          onClick={() => setOpen((v) => !v)}
        />
      </div>
      {open && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Unread notifications"
          className="panel fixed bottom-[calc(80px+env(safe-area-inset-bottom))] left-2 right-2 z-[61] flex max-h-[min(70dvh,560px)] flex-col overflow-hidden sm:left-6 sm:right-auto sm:w-[380px]"
        >
          <div className="flex shrink-0 items-center justify-between gap-2 border-b-2 border-line bg-sunk px-3 py-2">
            <h2 className="text-base">Notifications</h2>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => void markRead(null)} className="stencil min-h-11 border-2 border-line bg-paper px-2 text-[10px]">
                Mark all read
              </button>
              <button type="button" aria-label="Close notifications" onClick={() => setOpen(false)} className="grid min-h-11 min-w-11 place-items-center border-2 border-line bg-paper text-lg leading-none">
                ×
              </button>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {SEVERITY_ORDER.map((sev) => {
              const items = unread.filter((u) => u.severity === sev);
              if (items.length === 0) return null;
              return (
                <section key={sev} className="mb-3" aria-label={SEVERITY_LABEL[sev]}>
                  <h3 className="stencil flex items-center gap-2 text-xs">
                    <span aria-hidden="true" className={cn("inline-block size-3 rounded-full border border-line", FILL[sev])} />
                    {SEVERITY_LABEL[sev]} ({items.length})
                  </h3>
                  <ul className="mt-1 space-y-1">
                    {items.map((item) => (
                      <li key={item.id}>
                        <button type="button" onClick={() => void openItem(item)} className="block min-h-11 w-full border-2 border-line-soft px-2 py-1.5 text-left hover:border-line hover:bg-sunk">
                          <span className="block text-sm font-semibold">{item.title}</span>
                          {item.body && <span className="block text-xs text-ink-muted">{item.body}</span>}
                          <span className="block font-mono text-[10px] text-ink-faint">{new Date(item.createdAt).toISOString().slice(0, 16).replace("T", " ")} UTC</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        </div>
      )}
    </>,
    document.body,
  );
}
