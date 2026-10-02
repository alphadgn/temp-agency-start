import { useLocation, useRouter } from "@tanstack/react-router";

/**
 * A Back button on every page but the front one. It returns to the page the
 * holder came from inside the app; opened straight from a link, with nowhere
 * to go back to, it goes to the front page instead of leaving the site.
 */
export function BackBar() {
  const router = useRouter();
  const pathname = useLocation({ select: (l) => l.pathname });
  if (pathname === "/") return null;

  const back = () => {
    if (router.history.canGoBack()) router.history.back();
    else void router.navigate({ to: "/" });
  };

  return (
    <div className="mx-auto max-w-6xl px-4 pt-3">
      <button
        type="button"
        onClick={back}
        aria-label="Go back"
        className="stencil inline-flex h-8 items-center gap-1.5 border-2 border-line bg-paper px-2.5 text-[11px] hard-sm"
      >
        <span aria-hidden className="text-sm leading-none">
          ←
        </span>
        Back
      </button>
    </div>
  );
}
