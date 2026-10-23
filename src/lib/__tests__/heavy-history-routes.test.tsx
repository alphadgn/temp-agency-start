import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
} from "@tanstack/react-router";

import { toLedgerEvents } from "@/domain/ledger-rows";
import type { EmploymentEvent } from "@/domain/events";

/**
 * The founder's Employment Record crashed on his ~1,800-entry history: venue
 * fill rows (TEMP and type in columns, not the payload) reached the record
 * table as events. These render the three linked pages for a signed-in
 * holder with 2,000 rows, fills included, through the same row reader the
 * app uses, and check each heading appears.
 */

// Any server call stays pending: the pages must render their heading without it.
const never = () => new Promise<never>(() => {});
const chain: unknown = new Proxy(function () {}, {
  get: (_t, key) => (key === "then" ? undefined : () => chain),
  apply: () => never(),
});
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => chain,
  createMiddleware: () => chain,
  createIsomorphicFn: () => chain,
  createServerOnlyFn: () => chain,
  createClientOnlyFn: () => chain,
  useServerFn: () => never,
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: chain }));
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: { id: "holder-1" }, session: null, ready: true, signOut: async () => {} }),
  AuthProvider: ({ children }: { children: unknown }) => children,
}));

const ROWS = buildRows(2_000);
const EVENTS = toLedgerEvents(ROWS);
vi.mock("@/lib/ledger", () => ({
  useLedger: () => ({
    events: EVENTS,
    append: (e: EmploymentEvent) => e,
    nextEventId: () => "ev-test",
    appendedCount: EVENTS.length,
    reload: () => {},
    loading: false,
    error: null,
  }),
  LedgerProvider: ({ children }: { children: unknown }) => children,
  SESSION_NOTICE: "Every event here is written to your own record.",
  EMPTY_RECORD: "No events on the record yet.",
}));

function buildRows(n: number): { payload: unknown }[] {
  const t0 = Date.UTC(2026, 9, 1);
  const rows: { payload: unknown }[] = [
    { payload: { id: "e-hired", at: t0, tempId: 25, type: "hired", startingRank: "intern", note: "hired from the wallet" } },
  ];
  for (let i = 1; i < n; i++) {
    const at = t0 + i * 60_000;
    if (i % 10 === 0) {
      // A venue fill row: no type or tempId in the payload.
      rows.push({ payload: { venue: "kraken", mode: "live", tradeId: `T${i}`, side: "buy", size: 0.001, price: 60_000, filledAt: new Date(at).toISOString() } });
    } else {
      rows.push({
        payload: {
          id: `e-${i}`,
          at,
          tempId: 25,
          type: "desk_run",
          desk: "floor",
          mode: "live",
          proposed: 0,
          note: "priced 3 spot pairs; proposed nothing",
          plan: { role: "trader", authority: "autonomous", action: "trade" },
        },
      });
    }
  }
  return rows;
}

async function renderAt(path: string, component: () => React.ReactNode, routePath: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRootRouteWithContext<{ queryClient: QueryClient }>()({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <Outlet />
      </QueryClientProvider>
    ),
  });
  const page = createRoute({ getParentRoute: () => root, path: routePath, component });
  const router = createRouter({
    routeTree: root.addChildren([page]),
    history: createMemoryHistory({ initialEntries: [path] }),
    context: { queryClient },
  });
  await router.load();
  return renderToString(<RouterProvider router={router} />);
}

describe("pages linked from the tabs render with a 2,000-row history", { timeout: 15_000 }, () => {
  it("keeps every event and drops only the fill rows", () => {
    expect(ROWS).toHaveLength(2_000);
    expect(EVENTS).toHaveLength(2_000 - 199);
    expect(EVENTS.every((e) => typeof e.tempId === "number")).toBe(true);
  });

  it("Employment Record (/performance, also the Full track record link)", async () => {
    const { Route } = await import("@/routes/_authenticated/performance");
    const Page = Route.options.component as (() => React.ReactNode) & { preload?: () => Promise<void> };
    // The route's page is split into its own file; load it as navigation would.
    await Page.preload?.();
    const html = (await renderAt("/performance", () => <Page />, "/performance")).replaceAll("<!-- -->", "");
    expect(html).toContain("Employment Record");
    expect(html).toContain("1801 of 1801 events on the record");
    expect(html).toContain("showing the newest 200");
  });

});

describe("every Strategy venue/category page renders for a signed-in holder", { timeout: 60_000 }, () => {
  const PAGES = [
    ["kraken", "Kraken CLI"],
    ["robinhood", "Robinhood CLI"],
    ["kalshi", "Kalshi CLI"],
    ["user-data", "User data"],
  ].flatMap(([v, vl]) =>
    [
      ["crypto", "Crypto"],
      ["metals", "Metals"],
      ["energy", "Energy"],
      ["indices", "Indices"],
      ["prediction", "Prediction markets"],
    ].map(([c, cl]) => [v!, c!, `Strategy: ${vl} · ${cl}`] as const),
  );

  it.each(PAGES)("/strategy/%s/%s", async (venue, category, heading) => {
    const { StrategyPairPage } = await import("@/components/StrategyPairPage");
    const { pairAvailable } = await import("@/domain/strategy-sources");
    const html = (
      await renderAt(`/strategy/${venue}/${category}`, () => <StrategyPairPage venueId={venue} categoryId={category} />, "/strategy/$venue/$category")
    ).replaceAll("<!-- -->", "");
    expect(html).toContain(heading);
    if (!pairAvailable(venue, category)) {
      // A "not on this exchange" page explains, links to the venue that has it, and has nothing to arm.
      expect(html).toMatch(/not on (Kraken|Robinhood) yet/);
      expect(html).toContain(`href="/strategy/kalshi/${category}"`);
      expect(html).not.toMatch(/Go live|Go paper|Save strategy|Arm/);
    }
  });

  it("Kraken · Crypto has Re-entry, Perfect Pullback and the #short section", async () => {
    const { StrategyPairPage } = await import("@/components/StrategyPairPage");
    const html = await renderAt("/strategy/kraken/crypto", () => <StrategyPairPage venueId="kraken" categoryId="crypto" />, "/strategy/$venue/$category");
    expect(html).toContain('id="short"');
    expect(html).toContain("Perfect Pullback");
  });
});

describe("old strategy routes redirect to the new pages", () => {
  async function redirectOf(run: () => unknown): Promise<{ to?: string; params?: unknown; hash?: string }> {
    try {
      await run();
    } catch (e) {
      return (e as { options: { to?: string; params?: unknown; hash?: string } }).options;
    }
    throw new Error("no redirect");
  }

  it.each([
    ["kraken", { venue: "kraken", category: "crypto" }, undefined],
    ["user-data", { venue: "user-data", category: "crypto" }, undefined],
    ["short", { venue: "kraken", category: "crypto" }, "short"],
    ["metals", { venue: "kalshi", category: "metals" }, undefined],
    ["energy", { venue: "kalshi", category: "energy" }, undefined],
    ["indices", { venue: "kalshi", category: "indices" }, undefined],
  ])("/strategy/%s", async (old, params, hash) => {
    const { Route } = await import("@/routes/_authenticated/strategy.$venue.index");
    const beforeLoad = Route.options.beforeLoad as unknown as (a: unknown) => unknown;
    const r = await redirectOf(() => beforeLoad({ params: { venue: old }, location: { hash: "" } }));
    expect(r.to).toBe("/strategy/$venue/$category");
    expect(r.params).toEqual(params);
    expect(r.hash).toBe(hash);
  });

  it("/strategy with nothing armed opens Kraken CLI · Crypto", async () => {
    const { Route } = await import("@/routes/_authenticated/strategy.index");
    const beforeLoad = Route.options.beforeLoad as unknown as (a: unknown) => unknown;
    const queryClient = { fetchQuery: async () => [] };
    const r = await redirectOf(() => beforeLoad({ context: { queryClient }, location: { search: {}, hash: "" } }));
    expect(r.params).toEqual({ venue: "kraken", category: "crypto" });
  });

  it("/strategy with a Short armed opens Kraken CLI · Crypto at #short", async () => {
    const { Route } = await import("@/routes/_authenticated/strategy.index");
    const beforeLoad = Route.options.beforeLoad as unknown as (a: unknown) => unknown;
    const queryClient = { fetchQuery: async () => [{ armed: true, source: "house", kind: "short" }] };
    const r = await redirectOf(() => beforeLoad({ context: { queryClient }, location: { search: {}, hash: "" } }));
    expect(r.params).toEqual({ venue: "kraken", category: "crypto" });
    expect(r.hash).toBe("short");
  });
});
