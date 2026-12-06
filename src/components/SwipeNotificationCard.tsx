import { useEffect, useRef, useState, type ReactNode, type PointerEvent } from "react";
import { Check, Trash2 } from "lucide-react";
import { notificationSwipeAction, swipeAxis, type NotificationSwipeAction } from "@/domain/notification-swipe";

/** Pointer Events cover mouse, touch and pen. Native vertical scrolling stays enabled. */
export function SwipeNotificationCard({ children, preview, label, className, active, onOpen, onAction }: {
  children: ReactNode;
  preview: boolean;
  label: string;
  className: string;
  active: boolean;
  onOpen: () => void;
  onAction: (action: NotificationSwipeAction) => Promise<void>;
}) {
  const surface = useRef<HTMLButtonElement>(null);
  const animation = useRef<Animation | null>(null);
  const gesture = useRef<{ id: number; x: number; y: number; dx: number; axis: ReturnType<typeof swipeAxis> } | null>(null);
  const suppressClick = useRef(false);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [offset, setOffset] = useState(0);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (!preview || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    animation.current = surface.current?.animate([
      { transform: "translateX(0)", offset: 0 },
      { transform: "translateX(64px)", offset: 0.2 },
      { transform: "translateX(64px)", offset: 0.35 },
      { transform: "translateX(0)", offset: 0.5 },
      { transform: "translateX(-64px)", offset: 0.7 },
      { transform: "translateX(-64px)", offset: 0.85 },
      { transform: "translateX(0)", offset: 1 },
    ], { duration: 2200, delay: 300, easing: "ease-in-out" }) ?? null;
    return () => animation.current?.cancel();
  }, [preview]);

  const act = async (action: NotificationSwipeAction) => {
    if (pending.current) return;
    animation.current?.cancel();
    pending.current = true;
    setBusy(true);
    setOffset(action === "read" ? 72 : -72);
    try { await onAction(action); }
    catch { setOffset(0); } // Parent announces the error; keep the card retryable.
    finally { pending.current = false; setBusy(false); }
  };

  const finish = (e: PointerEvent<HTMLDivElement>, cancelled = false) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    gesture.current = null;
    setDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    const action = !cancelled && g.axis === "horizontal"
      ? notificationSwipeAction(g.dx, e.currentTarget.clientWidth) : null;
    if (action) void act(action);
    else setOffset(0);
  };

  return (
    <li className="relative overflow-hidden border border-line-soft" aria-busy={busy}>
      <div className="absolute inset-0 flex justify-between" aria-hidden="true">
        <div className="flex w-1/2 items-center gap-1 bg-on pl-1.5 font-mono text-[9px] font-bold text-paper"><Check size={12} /> READ</div>
        <div className="flex w-1/2 items-center justify-end gap-1 bg-tie pr-1.5 font-mono text-[9px] font-bold text-white">DELETE <Trash2 size={12} /></div>
      </div>
      <div className="relative" style={{ touchAction: "pan-y" }}
        onPointerDown={(e) => {
          animation.current?.cancel();
          if (pending.current || !e.isPrimary || (e.pointerType === "mouse" && e.button !== 0) || (e.target as Element).closest("[data-notification-action]")) return;
          suppressClick.current = false;
          gesture.current = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, axis: null };
        }}
        onPointerMove={(e) => {
          const g = gesture.current;
          if (!g || g.id !== e.pointerId) return;
          const dx = e.clientX - g.x;
          const dy = e.clientY - g.y;
          g.axis ??= swipeAxis(dx, dy);
          if (g.axis) suppressClick.current = true;
          if (g.axis !== "horizontal") return;
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.setPointerCapture(e.pointerId);
          e.preventDefault();
          g.dx = dx;
          setDragging(true);
          setOffset(Math.max(-e.currentTarget.clientWidth * 0.65, Math.min(e.currentTarget.clientWidth * 0.65, dx)));
        }}
        onPointerUp={(e) => finish(e)}
        onPointerCancel={(e) => finish(e, true)}
        onLostPointerCapture={(e) => {
          // Touch starts with implicit capture on the button. Moving capture to
          // this wrapper emits a bubbling lost event from that button, not a cancellation.
          if (e.target === e.currentTarget) finish(e, true);
        }}
      >
        <button ref={surface} type="button" disabled={busy} aria-current={active ? "true" : undefined}
          aria-label={label}
          onClick={(e) => { if ((!suppressClick.current || e.detail === 0) && !pending.current) onOpen(); }}
          className={className}
          style={{ transform: `translateX(${offset}px)`, transition: dragging ? "none" : "transform 180ms ease-out" }}
        >{children}</button>
      </div>
      <div className="relative flex border-t border-line-soft bg-paper">
        <button type="button" data-notification-action disabled={busy} onClick={() => void act("read")}
          aria-label={`Mark read: ${label}`} className="flex min-h-11 flex-1 items-center justify-center gap-1 border-r border-line-soft font-mono text-[10px] text-ink disabled:opacity-50"><Check size={12} /> Mark read</button>
        <button type="button" data-notification-action disabled={busy} onClick={() => void act("delete")}
          aria-label={`Delete: ${label}`} className="flex min-h-11 flex-1 items-center justify-center gap-1 font-mono text-[10px] text-ink disabled:opacity-50"><Trash2 size={12} /> Delete</button>
      </div>
    </li>
  );
}