import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useRouter } from "@tanstack/react-router";

import {
  formatNotificationTimestamp,
  SEVERITY_LABEL,
  SEVERITY_ORDER,
  unreadBadges,
  type Severity,
} from "@/domain/notifications";
import { deleteNotification, markNotificationsRead, readNotifications, type FeedItem } from "@/lib/notifications.functions";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { SwipeNotificationCard } from "@/components/SwipeNotificationCard";
import { Bell, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { notificationHref, parseNotificationHref } from "@/domain/notification-routing";
import { clearHashFocus, focusHashTarget } from "@/components/HashFocus";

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
  const router = useRouter();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const read = useServerFn(readNotifications);
  const markFn = useServerFn(markNotificationsRead);
  const deleteFn = useServerFn(deleteNotification);
  const markMutation = useMutation({ mutationFn: markFn });
  const deleteMutation = useMutation({ mutationFn: deleteFn });
  const qc = useQueryClient();
  const q = useQuery({ queryKey: [...KEY, user?.id], queryFn: () => read(), enabled: ready && !!user, refetchInterval: 30_000, refetchOnWindowFocus: true });
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<Severity | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [view, setView] = useState<"list" | "detail">("list");
  const [message, setMessage] = useState("");
  const [previewId, setPreviewId] = useState<string | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const unread = q.data?.unread ?? [];
  const canViewReview = q.data?.canViewReview ?? false;
  const badges = useMemo(() => unreadBadges(unread.map((u) => ({ severity: u.severity, read: false }))), [unread]);
  const top = badges[0]?.severity ?? null;
  const activeItem = useMemo(() => (activeId ? unread.find((u) => u.id === activeId) ?? null : null), [unread, activeId]);

  // Capture the opening card, not a new card after each successful action.
  const visibleUnread = useRef(unread);
  visibleUnread.current = unread;
  useEffect(() => {
    const firstSeverity = SEVERITY_ORDER.find((sev) => (!filter || sev === filter) && visibleUnread.current.some((u) => u.severity === sev));
    setPreviewId(open && view === "list" ? visibleUnread.current.find((u) => u.severity === firstSeverity)?.id ?? null : null);
  }, [open, view, filter]);

  useEffect(() => {
    if (unread.length === 0) {
      setOpen(false);
      setActiveId(null);
      setView("list");
      clearHashFocus();
    }
  }, [unread.length]);
  useEffect(() => {
    if (activeId && !activeItem) {
      setActiveId(null);
      setView("list");
      clearHashFocus();
    }
  }, [activeId, activeItem]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (activeItem) return;
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    const onDown = (e: PointerEvent) => {
      if (activeItem) return;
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
  }, [open, activeItem]);

  if (!mounted || !user || !q.data?.showButton || unread.length === 0 || top === null) return null;

  const markRead = async (ids: string[] | null) => {
    setMessage("");
    try {
      await markMutation.mutateAsync({ data: { ids } });
      qc.setQueryData([...KEY, user?.id], (old: typeof q.data) => (old ? { ...old, unread: ids === null ? [] : old.unread.filter((u) => !ids.includes(u.id)) } : old));
    } catch {
      setMessage("The notice could not be marked read. Please try again.");
      throw new Error("The notice could not be marked read.");
    } finally {
      void qc.invalidateQueries({ queryKey: KEY });
    }
  };
  const deleteItem = async (id: string) => {
    setMessage("");
    try {
      await deleteMutation.mutateAsync({ data: { id } });
      qc.setQueryData([...KEY, user?.id], (old: typeof q.data) => old ? { ...old, unread: old.unread.filter((u) => u.id !== id) } : old);
    } catch {
      setMessage("The notification could not be deleted. Please try again.");
      throw new Error("The notification could not be deleted.");
    } finally { void qc.invalidateQueries({ queryKey: KEY }); }
  };
  const openItem = (item: FeedItem) => {
    clearHashFocus();
    setMessage("");
    setActiveId(item.id);
    setView("detail");
    setOpen(true);
    const href = notificationHref(item);
    if (href) {
      const { path, hash } = parseNotificationHref(href);
      const samePath = window.location.pathname === path;
      if (!samePath) {
        router.history.push(href);
      } else if (hash && window.location.hash !== hash) {
        window.history.replaceState(null, "", href);
      }
      if (hash) {
        window.setTimeout(() => focusHashTarget(hash, true), samePath ? 0 : 120);
      }
    }
  };
  const closeItem = async (item: FeedItem) => {
    try {
      await markRead([item.id]);
      setActiveId(null);
      setView("list");
      setOpen(false);
      clearHashFocus();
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
            if (activeItem) {
              setOpen(true);
              setView("detail");
              return;
            }
            setFilter(null);
            setView("list");
            setOpen((v) => !v);
          }}
          className={cn("hard relative grid size-[52px] place-items-center rounded-full border-2 border-line p-0 sm:size-[60px]", FILL[top], top === "critical" && "sev-pulse")}>
          {canViewReview && unread.some((u) => u.severity === "market" || u.kind === "risk_review") ? <RefreshCw className="size-6" /> : <Bell className="size-6" />}
        </Button>
        <div className="pointer-events-none absolute inset-0">
          {badges.map(({ severity, count }, i) => <Button key={severity} type="button" style={ARC[i % ARC.length]} aria-label={`${count} unread ${SEVERITY_LABEL[severity]} notifications`}
            title={SEVERITY_LABEL[severity]} onClick={() => { setFilter(severity); setView("list"); setOpen(true); }}
            className={cn("pointer-events-auto absolute grid size-5 min-w-5 place-items-center rounded-full border border-line p-0 font-mono text-[9px] font-bold leading-none", FILL[severity])}>{count > 9 ? "9+" : count}</Button>)}
        </div>
      </div>
      {open && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          role="dialog"
          aria-label="Unread notifications"
          className={cn(
            "panel fixed bottom-[calc(80px+env(safe-area-inset-bottom))] left-2 right-2 z-[61] flex max-h-[min(70dvh,560px)] flex-col overflow-hidden sm:left-6 sm:right-auto sm:w-[400px]",
            activeItem && view === "detail" && "ring-2 ring-lime ring-offset-2 ring-offset-paper",
          )}
        >
          {activeItem && view === "detail" ? (
            <>
              <div className="flex shrink-0 items-center justify-between gap-2 border-b-2 border-line bg-sunk px-3 py-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span aria-hidden="true" className={cn("inline-block size-3 shrink-0 rounded-full border border-line", FILL[activeItem.severity])} />
                  <span className="stencil truncate text-xs text-ink">{SEVERITY_LABEL[activeItem.severity]}</span>
                </div>
                <span className="shrink-0 font-mono text-[11px] text-ink-muted">
                  {formatNotificationTimestamp(activeItem.createdAt)}
                </span>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto bg-paper p-3 text-ink">
                {message && <p role="alert" className="mb-2 font-mono text-xs text-tie">{message}</p>}
                <h2 className="text-base font-semibold text-ink">{activeItem.title}</h2>
                {activeItem.body && (
                  <p className="mt-2 whitespace-pre-wrap break-words text-sm text-ink-muted">{activeItem.body}</p>
                )}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t-2 border-line-soft pt-3">
                  <button
                    type="button"
                    onClick={() => setView("list")}
                    className="stencil min-h-11 cursor-pointer border-2 border-line bg-paper px-3 py-2 text-xs text-ink hover:bg-sunk"
                  >
                    Back to list ({unread.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => void closeItem(activeItem)}
                    className="stencil min-h-11 cursor-pointer border-2 border-line bg-lime px-4 py-2 text-xs font-bold text-ink hard-sm"
                  >
                    Close notification
                  </button>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="flex shrink-0 items-center justify-between gap-2 border-b-2 border-line bg-sunk px-3 py-2">
                <h2 className="text-base text-ink">{filter ? SEVERITY_LABEL[filter] : "Notifications"}</h2>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const ids = filter ? unread.filter((u) => u.severity === filter).map((u) => u.id) : null;
                      if (!ids || (activeId && ids.includes(activeId))) {
                        setActiveId(null);
                        setView("list");
                        clearHashFocus();
                      }
                      void markRead(ids).catch(() => {});
                    }}
                    className="stencil min-h-11 cursor-pointer border-2 border-line bg-paper px-2.5 text-[10px] text-ink hover:bg-sunk"
                  >
                    Mark all read
                  </button>
                  <button
                    type="button"
                    aria-label="Close notifications"
                    onClick={() => {
                      setOpen(false);
                      setActiveId(null);
                      clearHashFocus();
                    }}
                    className="grid min-h-11 min-w-11 cursor-pointer place-items-center border-2 border-line bg-paper text-lg leading-none text-ink hover:bg-sunk"
                  >
                    ×
                  </button>
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-3">
                <p className="mb-2 font-mono text-[10px] text-ink-muted">Swipe left to delete. Swipe right to mark read.</p>
                {message && <p role="alert" className="mb-2 font-mono text-xs text-tie">{message}</p>}
                {filter && (
                  <button
                    type="button"
                    className="mb-2 min-h-11 cursor-pointer border-2 border-line-soft bg-paper px-3 py-1 font-mono text-xs text-ink hover:border-line hover:bg-sunk"
                    onClick={() => setFilter(null)}
                  >
                    All notifications
                  </button>
                )}
                {SEVERITY_ORDER.filter((sev) => !filter || sev === filter).map((sev) => {
                  const items = unread.filter((u) => u.severity === sev);
                  if (items.length === 0) return null;
                  return (
                    <section key={sev} className="mb-3 last:mb-0" aria-label={SEVERITY_LABEL[sev]}>
                      <h3 className="stencil flex items-center gap-2 text-xs text-ink">
                        <span aria-hidden="true" className={cn("inline-block size-3 rounded-full border border-line", FILL[sev])} />
                        {SEVERITY_LABEL[sev]} ({items.length})
                      </h3>
                      <ul className="mt-1.5 space-y-2">
                        {items.map((item) => {
                          const isActive = activeId === item.id;
                          return (
                            <SwipeNotificationCard key={item.id}
                                preview={previewId === item.id}
                                label={item.title}
                                active={isActive}
                                onOpen={() => openItem(item)}
                                onAction={(action) => action === "read" ? markRead([item.id]) : deleteItem(item.id)}
                                className={cn(
                                  "block w-full cursor-pointer border-2 px-3 py-2 text-left whitespace-normal transition-colors",
                                  isActive
                                    ? "border-line bg-sunk text-ink ring-2 ring-lime ring-offset-1 ring-offset-paper"
                                    : "border-line-soft bg-paper text-ink hover:border-line hover:bg-sunk",
                                )}
                              >
                                <span className="flex items-start justify-between gap-2">
                                  <span className="block text-sm font-semibold leading-snug text-ink">{item.title}</span>
                                  {isActive && (
                                    <span className="stencil shrink-0 border border-line bg-lime px-1.5 py-0.5 text-[10px] text-ink">
                                      Open
                                    </span>
                                  )}
                                </span>
                                <span className="mt-0.5 block font-mono text-[11px] text-ink-muted">
                                  {formatNotificationTimestamp(item.createdAt)}
                                </span>
                                {item.body && (
                                  <span className="mt-1 block line-clamp-2 text-xs text-ink-muted">{item.body}</span>
                                )}
                            </SwipeNotificationCard>
                          );
                        })}
                      </ul>
                    </section>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}
    </>,
    document.body,
  );
}
