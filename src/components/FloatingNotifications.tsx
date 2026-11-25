import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { SEVERITY_LABEL, SEVERITY_ORDER, unreadBadges, type Severity } from "@/domain/notifications";
import { markNotificationsRead, readNotifications, type FeedItem } from "@/lib/notifications.functions";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Bell, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { notificationHref, RISK_REVIEW_HREF } from "@/domain/notification-routing";

/** Badge spots on the lower semicircle of the round button (7, 6 and 5 o'clock), then outward. */
const ARC: readonly CSSProperties[] = [
  { left: "50%", bottom: "-8px", transform: "translateX(-50%)" },
  { left: "-4px", bottom: "2px" },
  { right: "-4px", bottom: "2px" },
  { left: "-12px", bottom: "18px" },
  { right: "-12px", bottom: "18px" },
];

const FILL: Record<Severity, string> = {
  critical: "bg-sev-critical text-paper",
  live_severe: "bg-sev-severe text-ink",
  live_low: "bg-sev-low text-ink",
  paper: "bg-sev-paper text-paper",
  market: "bg-sev-market text-paper ring-2 ring-sev-market ring-offset-2 ring-offset-paper",
};
const KEY = ["notifications-unread"] as const;

/**
 * The floating notifications button: same size as the Help button, on the
 * opposite side, shown only while something is unread. Its colour is the most
 * severe unread level (red pulses); one badge per level with unread items.
 */
export function FloatingNotifications() {
  const { user, ready } = useAuth();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const read = useServerFn(readNotifications);
  const mark = useServerFn(markNotificationsRead);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: [...KEY, user?.id], queryFn: () => read(), enabled: ready && !!user, refetchInterval: 30_000, refetchOnWindowFocus: true });
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<Severity | null>(null);
  const [message, setMessage] = useState("");
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const unread = q.data?.unread ?? [];
  const canViewReview = q.data?.canViewReview ?? false;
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
      if (!panelRef.current?.contains(t) && !buttonRef.current?.contains(t) && !(t instanceof Element && t.closest('[aria-label="Unread notifications"]'))) setOpen(false);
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
    qc.setQueryData([...KEY, user?.id], (old: typeof q.data) => (old ? { ...old, unread: ids === null ? [] : old.unread.filter((u) => !ids.includes(u.id)) } : old));
    try {
      await mark({ data: { ids } });
    } catch {
      setMessage("The notice could not be marked read. Please try again.");
      throw new Error("The notice could not be marked read.");
    } finally {
      void qc.invalidateQueries({ queryKey: KEY });
    }
  };
  const openItem = async (item: FeedItem) => {
    try {
      await markRead([item.id]);
      const href = notificationHref(item);
      if (href) window.location.assign(href);
    } catch { /* Keep the feed open with the error. */ }
  };
  const summary = badges.map((b) => `${b.count} ${SEVERITY_LABEL[b.severity].toLowerCase()}`).join(", ");

  return createPortal(
    <>
      <div className="fixed bottom-[calc(22px+env(safe-area-inset-bottom))] left-4 z-[60] sm:left-6" ref={panelRef}>
        <Button ref={buttonRef} type="button" aria-haspopup="dialog" aria-expanded={open}
          aria-label={canViewReview ? `Daily risk review and notifications: ${summary} unread` : `Notifications: ${summary} unread`}
          title={canViewReview ? "Daily risk review & updates" : "Notifications"}
          onClick={() => {
            const review = canViewReview ? unread.filter((u) => u.kind === "risk_review") : [];
            if (canViewReview && review.length > 0 && review.length === unread.length) {
              void markRead(review.map((u) => u.id)).catch(() => {}).finally(() => window.location.assign(RISK_REVIEW_HREF));
              return;
            }
            setFilter(null); setOpen((v) => !v);
          }}
          className={cn("hard relative grid size-[52px] place-items-center rounded-full border-2 border-line p-0 sm:size-[60px]", FILL[top], top === "critical" && "sev-pulse")}>
          {canViewReview && unread.some((u) => u.severity === "market" || u.kind === "risk_review") ? <RefreshCw className="size-6" /> : <Bell className="size-6" />}
        </Button>
        <div className="pointer-events-none absolute inset-0">
          {badges.map(({ severity, count }, i) => <Button key={severity} type="button" style={ARC[i % ARC.length]} aria-label={`${count} unread ${SEVERITY_LABEL[severity]} notifications`}
            title={SEVERITY_LABEL[severity]} onClick={() => { setFilter(severity); setOpen(true); }}
            className={cn("pointer-events-auto absolute grid size-5 min-w-5 place-items-center rounded-full border border-line p-0 font-mono text-[9px] font-bold leading-none", FILL[severity])}>{count > 9 ? "9+" : count}</Button>)}
        </div>
      </div>
      {open && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          role="dialog"
          aria-label="Unread notifications"
          className="panel fixed bottom-[calc(80px+env(safe-area-inset-bottom))] left-2 right-2 z-[61] flex max-h-[min(70dvh,560px)] flex-col overflow-hidden sm:left-6 sm:right-auto sm:w-[380px]"
        >
          <div className="flex shrink-0 items-center justify-between gap-2 border-b-2 border-line bg-sunk px-3 py-2">
            <h2 className="text-base">{filter ? SEVERITY_LABEL[filter] : "Notifications"}</h2>
            <div className="flex items-center gap-2">
              <Button type="button" onClick={() => void markRead(filter ? unread.filter(u => u.severity === filter).map(u => u.id) : null).catch(() => {})} className="stencil min-h-11 border-2 border-line bg-paper px-2 text-[10px]">
                Mark all read
              </Button>
              <Button type="button" aria-label="Close notifications" onClick={() => setOpen(false)} className="grid min-h-11 min-w-11 place-items-center border-2 border-line bg-paper text-lg leading-none">
                ×
              </Button>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {message && <p role="alert" className="mb-2 font-mono text-xs text-tie">{message}</p>}
            {filter && <Button variant="ghost" className="mb-2 min-h-11 font-mono text-xs" onClick={() => setFilter(null)}>All notifications</Button>}
            {SEVERITY_ORDER.filter(sev => !filter || sev === filter).map((sev) => {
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
                        <Button type="button" onClick={() => void openItem(item)} className="block min-h-11 w-full border-2 border-line-soft px-2 py-1.5 text-left hover:border-line hover:bg-sunk">
                          <span className="block text-sm font-semibold">{item.title}</span>
                          {item.body && <span className="block text-xs text-ink-muted">{item.body}</span>}
                          <span className="block font-mono text-[10px] text-ink-faint">{new Date(item.createdAt).toISOString().slice(0, 16).replace("T", " ")} UTC</span>
                        </Button>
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
