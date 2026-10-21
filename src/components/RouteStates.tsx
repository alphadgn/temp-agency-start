import { useEffect, useState } from "react";
import { useRouter, useRouterState, type ErrorComponentProps } from "@tanstack/react-router";
import { reportLovableError } from "@/lib/lovable-error-reporting";

/**
 * Loading and error states every page gets: a bar the moment a tab is tapped,
 * a "Loading" panel if the page takes longer than 100 ms, and an error panel
 * with Retry in place of the page (the nav stays) instead of a blank screen.
 */

/** Thin bar under the nav while the router is moving to the next page. */
export function RouteProgress() {
  const busy = useRouterState({ select: (s) => s.status === "pending" || s.isLoading });
  // Only after hydration: the server never has a navigation in flight.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!busy || !mounted) return null;
  return (
    <div
      role="progressbar"
      aria-label="Loading page"
      className="fixed inset-x-0 top-0 z-[60] h-1 bg-lime"
    />
  );
}

export function RoutePending() {
  return (
    <main className="mx-auto max-w-6xl px-4 py-6" aria-busy="true">
      <div role="status" className="stencil border-2 border-line bg-paper p-4 text-ink-muted">
        Loading the page…
      </div>
    </main>
  );
}

/** A page's code file went missing: the app was updated since this tab opened. */
export function isStaleChunkError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? "");
  return /dynamically imported module|Importing a module script failed|error loading dynamically imported|Loading chunk|Failed to fetch dynamically/i.test(
    msg,
  );
}

const RELOAD_KEY = "temp-agency:chunk-reload";

/** Reload once to fetch the current version; never loop. */
export function reloadOnceForNewVersion(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
    if (Date.now() - last < 30_000) return false;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}

export function RouteError({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  const stale = isStaleChunkError(error);
  useEffect(() => {
    if (stale && reloadOnceForNewVersion()) return;
    console.error(error);
    reportLovableError(error, { boundary: "tanstack_route_error_component" });
  }, [error, stale]);
  const message = error instanceof Error ? error.message : String(error);
  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <div role="alert" className="border-2 border-line bg-paper p-4">
        <h1 className="text-xl">This page didn&apos;t load</h1>
        <p className="mt-2 text-sm text-ink-muted">
          {stale
            ? "The app was updated since this tab opened. Retry loads the current version."
            : "Your TEMPs, trades and settings are unaffected. Retry reads the page again."}
        </p>
        <p className="mt-2 break-words font-mono text-xs text-ink-faint">{message}</p>
        <button
          type="button"
          onClick={() => {
            if (stale) {
              window.location.reload();
              return;
            }
            void router.invalidate();
            reset();
          }}
          className="stencil mt-4 min-h-11 border-2 border-line bg-lime px-4 py-2 text-ink"
        >
          Retry
        </button>
      </div>
    </main>
  );
}
