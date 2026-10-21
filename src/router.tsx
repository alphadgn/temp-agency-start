import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";
import { RouteError, RoutePending } from "@/components/RouteStates";

export const getRouter = () => {
  const queryClient = new QueryClient();

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    defaultPreloadStaleTime: 0,
    // Every page: a loading panel after 100 ms, and its own error panel with
    // Retry, so one broken page never blanks the whole app.
    defaultPendingComponent: RoutePending,
    defaultPendingMs: 100,
    defaultPendingMinMs: 200,
    defaultErrorComponent: RouteError,
  });

  return router;
};
