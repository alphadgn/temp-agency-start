import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export const EMPLOYEE_QUERY_KEYS = ["employee-positions", "open-positions", "proposals", "assignments", "strategies", "agent-commissions", "agents", "funds"] as const;

/** Data-free private doorbell. A burst is one reread, never one request per fill. */
export function useEmployeeLive(userId: string | null, reload: () => void) {
  const qc = useQueryClient();
  const [status, setStatus] = useState("Connecting live updates");
  useEffect(() => {
    if (!userId) return;
    let disposed = false;
    let subscribed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      if (timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        if (disposed) return;
        reload();
        for (const key of EMPLOYEE_QUERY_KEYS) void qc.invalidateQueries({ queryKey: [key] });
      }, 250);
    };
    const ch = supabase.channel(`employee-cards:${userId}`, { config: { private: true } })
      .on("broadcast", { event: "changed" }, refresh)
      .subscribe((s) => {
        if (disposed) return;
        if (s === "SUBSCRIBED") {
          setStatus("Live record updates connected");
          const cached = qc.getQueryState(["employee-positions", userId]);
          if (subscribed || (cached && !cached.isInvalidated && cached.fetchStatus !== "fetching" && Date.now() - cached.dataUpdatedAt > 10_000)) refresh();
          subscribed = true;
        } else if (s === "CHANNEL_ERROR" || s === "TIMED_OUT" || s === "CLOSED") {
          setStatus("Live updates reconnecting; periodic refresh active");
        }
      });
    const focus = () => refresh();
    const visible = () => { if (document.visibilityState === "visible") refresh(); };
    window.addEventListener("online", focus);
    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", visible);
    return () => {
      disposed = true;
      clearTimeout(timer);
      window.removeEventListener("online", focus);
      window.removeEventListener("focus", focus);
      document.removeEventListener("visibilitychange", visible);
      void supabase.removeChannel(ch);
    };
  }, [userId, reload, qc]);
  return status;
}