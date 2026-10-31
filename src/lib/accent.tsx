import { useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { isAccentVenue, type AccentVenue } from "@/domain/accent";
import { readAccent, saveAccent } from "@/lib/accent.functions";
import { useAuth } from "@/lib/auth";

export const ACCENT_KEY = ["accent"] as const;

function apply(venue: AccentVenue | null) {
  if (typeof document === "undefined") return;
  if (venue) document.documentElement.dataset["accent"] = venue;
  else delete document.documentElement.dataset["accent"];
}

/** Reads the signed-in holder's saved accent and applies it to the whole app. Renders nothing. */
export function AccentSync() {
  const { user } = useAuth();
  const read = useServerFn(readAccent);
  const q = useQuery({ queryKey: [...ACCENT_KEY, user?.id ?? "anon"], queryFn: () => read(), enabled: !!user, staleTime: Infinity, retry: false });
  const venue = user ? q.data?.venue ?? null : null;
  useEffect(() => apply(venue), [venue]);
  return null;
}

/** Called by a Strategy venue page: that venue becomes the accent, saved for the holder, until they pick another. */
export function useSelectAccent(venueId: string) {
  const { user } = useAuth();
  const save = useServerFn(saveAccent);
  const qc = useQueryClient();
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (!user || !isAccentVenue(venueId) || last.current === venueId) return;
    last.current = venueId;
    const key = [...ACCENT_KEY, user.id];
    const current = qc.getQueryData<{ venue: AccentVenue | null }>(key)?.venue ?? null;
    apply(venueId);
    qc.setQueryData(key, { venue: venueId });
    if (current !== venueId) void save({ data: { venue: venueId } }).catch(() => undefined);
  }, [venueId, user, qc, save]);
}
