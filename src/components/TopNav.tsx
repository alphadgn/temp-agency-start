import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useAuth } from "@/lib/auth";


const MENU: { label: string; to: string }[] = [
  { label: "How it works", to: "/how-it-works" },
  { label: "Hire your TEMPs", to: "/hire" },
  { label: "Hire a TEMP", to: "/start" },
  { label: "My desk", to: "/dashboard" },
  { label: "Agency", to: "/agency" },
  { label: "The Floor", to: "/floor" },
  { label: "Jobs", to: "/jobs" },
  { label: "Strategy", to: "/strategy" },

  { label: "Trades", to: "/trades" },

  { label: "Training", to: "/training" },
  { label: "Collection", to: "/collection" },
  { label: "The Competition", to: "/competition" },
  { label: "Risk", to: "/risk" },
  { label: "Wallet", to: "/wallet" },
  { label: "Kraken", to: "/kraken" },
  { label: "Performance", to: "/performance" },
  { label: "Employment record", to: "/employment-record" },
  { label: "Profile", to: "/profile" },
];

export function TopNav() {
  const { user, signOut } = useAuth();
  const [wallet, setWallet] = useState(false);
  const [menu, setMenu] = useState(false);
  const drawerRef = useRef<HTMLElement | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);

  // Escape closes the drawer; Tab is trapped inside it while it is open.
  useEffect(() => {
    if (!menu) return;
    const node = drawerRef.current;
    node?.querySelector<HTMLElement>("button, a[href]")?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setMenu(false);
        menuButtonRef.current?.focus();
        return;
      }
      if (e.key !== "Tab" || !node) return;
      const focusable = Array.from(
        node.querySelectorAll<HTMLElement>("button, a[href], [tabindex]:not([tabindex='-1'])"),
      ).filter((el) => !el.hasAttribute("disabled"));
      if (focusable.length === 0) return;
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !node.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [menu]);

  return (
    <header className="sticky top-0 z-40 border-b-2 border-line bg-paper">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-2 px-4">
        <Link
          to="/"
          className="shrink-0 font-display text-base font-extrabold uppercase tracking-tight [word-spacing:0.2em] sm:text-lg"
        >
          TEMP Agency
        </Link>

        <div className="flex items-center gap-2">
          {user ? (
            <button
              type="button"
              onClick={() => void signOut()}
              className="stencil border-2 border-line bg-paper px-2 py-2 text-[10px] hard-sm sm:px-3 sm:text-xs"
            >
              Sign out
            </button>
          ) : (
            <a
              href="/auth"
              className="stencil border-2 border-line bg-lime px-2 py-2 text-[10px] hard-sm sm:px-3 sm:text-xs"
            >
              Sign in
            </a>

          )}

          <button
            type="button"
            onClick={() => setWallet((v) => !v)}
            className="stencil border-2 border-line bg-paper px-2 py-2 text-[10px] hard-sm sm:px-3 sm:text-xs"
          >
            Wallet
          </button>

          <button
            type="button"
            ref={menuButtonRef}
            onClick={() => setMenu(true)}
            aria-haspopup="dialog"
            aria-expanded={menu}
            className="stencil border-2 border-line bg-ink px-2 py-2 text-[10px] text-background sm:px-3 sm:text-xs"
          >
            Menu
          </button>
        </div>
      </div>

      {wallet && (
        <div className="mx-auto max-w-6xl px-4 pb-3">
          <div className="panel p-4">
            <div className="stencil text-ink-muted">Wallet</div>
            <p className="mt-2 font-mono text-sm">No wallet is connected.</p>
            <p className="mt-1 text-sm text-ink-muted">
              Nothing in this app can move funds. Orders are signed one at a time by your own
              wallet.
            </p>
          </div>
        </div>
      )}

      {menu && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-ink/40"
          onClick={() => setMenu(false)}
        >
          <nav
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-label="Site menu"
            className="h-full w-72 max-w-[85vw] overflow-y-auto border-l-2 border-line bg-paper p-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b-2 border-line pb-3">
              <span className="stencil text-ink-muted">Menu</span>
              <button type="button" onClick={() => setMenu(false)} className="stencil">
                Close
              </button>
            </div>
            <ul>
              {MENU.map((item) => (
                <li key={item.to} className="border-b-2 border-line-soft">
                  <Link
                    to={item.to}
                    onClick={() => setMenu(false)}
                    className="block py-3 font-display text-base font-bold uppercase tracking-tight"
                  >
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      )}
    </header>
  );
}
