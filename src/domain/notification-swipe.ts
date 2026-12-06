export type NotificationSwipeAction = "read" | "delete";

/** Horizontal intent only; ordinary scrolling must never consume a notification. */
export function swipeAxis(dx: number, dy: number): "horizontal" | "vertical" | null {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 10) return null;
  return Math.abs(dx) > Math.abs(dy) * 1.2 ? "horizontal" : "vertical";
}

export function notificationSwipeAction(dx: number, width: number): NotificationSwipeAction | null {
  if (width <= 0 || !Number.isFinite(dx) || !Number.isFinite(width)) return null;
  if (Math.abs(dx) < Math.min(90, width * 0.3)) return null;
  return dx < 0 ? "delete" : "read";
}