import type { ErrorComponentProps } from "@tanstack/react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { TopNav } from "@/components/TopNav";
import { HolderTutorialProvider } from "@/components/HolderTutorial";
import { HelpDesk } from "@/components/HelpDesk";
import { FloatingNotifications } from "@/components/FloatingNotifications";
import { StackTableLabels } from "@/components/StackTableLabels";
import { KillSwitchBanner } from "@/components/KillSwitchBanner";
import { KillSwitchButton } from "@/components/KillSwitchButton";
import { BackBar } from "@/components/BackBar";
import { RouteProgress, reloadOnceForNewVersion } from "@/components/RouteStates";
import { AutomationStrip } from "@/components/AutomationStrip";
import { AuthProvider } from "@/lib/auth";
import { AccentSync } from "@/lib/accent";
import { WalletRuntime } from "@/components/WalletRuntime";
import { THEME_BOOT_SCRIPT } from "@/lib/theme";
import { DISPLAY_BOOT_SCRIPT } from "@/lib/display";
import { LedgerProvider, useLedger } from "@/lib/ledger";
import { PlanProvider } from "@/lib/plan";
import { foldCareer } from "@/domain/career";
import { foldRoster } from "@/domain/roster";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-5xl font-bold sm:text-7xl text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "TEMP Agency" },
      {
        name: "description",
        content: "An employment marketplace for 2,222 user-owned digital workers.",
      },
      { name: "author", content: "TEMP Agency" },
      { name: "theme-color", content: "#f4f1e8" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-title", content: "TEMP Agency" },
      { name: "apple-mobile-web-app-status-bar-style", content: "default" },
      { property: "og:title", content: "TEMP Agency" },
      {
        property: "og:description",
        content: "An employment marketplace for 2,222 user-owned digital workers.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Archivo:wght@400;500;600;700;800;900&family=IBM+Plex+Mono:wght@400;500;600&display=swap",
      },
      { rel: "icon", type: "image/png", href: "/favicon.png" },
      { rel: "icon", href: "/favicon.ico", sizes: "any" },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-display="classic" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: DISPLAY_BOOT_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function GlobalStrip() {
  const { events } = useLedger();
  const statuses = foldRoster(events)
    .map((t) => foldCareer(t.tempId, events))
    .filter((c) => c.onShift)
    .map((c) => ({
      tempId: c.tempId,
      text: `on shift: ${c.unitsOfWork} units of work, ${c.decisionsRecorded} decisions, ${c.standAsides} stand-asides`,
    }));

  return <AutomationStrip events={events} statuses={statuses} />;
}

function SiteFooter() {
  return (
    <footer className="pb-helpdesk mt-12 border-t-2 border-line px-4 pt-6 text-center font-mono text-xs text-ink-muted">
      © 2026 TEMP Agency. All rights reserved.
    </footer>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  // A page's code file from an older version is gone after an update: load the current one.
  useEffect(() => {
    const onStale = (e: Event) => {
      if (reloadOnceForNewVersion()) e.preventDefault();
    };
    window.addEventListener("vite:preloadError", onStale);
    return () => window.removeEventListener("vite:preloadError", onStale);
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <LedgerProvider>
          <PlanProvider>
          <HolderTutorialProvider>
            <RouteProgress />
            <AccentSync />
            <TopNav />
            <KillSwitchBanner />
            <KillSwitchButton />
            <GlobalStrip />
            <BackBar />
            {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
            <Outlet />
            <SiteFooter />
            <HelpDesk />
            <FloatingNotifications />
            <StackTableLabels />
          </HolderTutorialProvider>
          </PlanProvider>
        </LedgerProvider>
        <WalletRuntime />
      </AuthProvider>
    </QueryClientProvider>
  );
}
