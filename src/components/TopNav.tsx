import { useEffect, useRef, useState, type MouseEvent } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { useAuth } from "@/lib/auth";
import { requestWalletDialog } from "@/lib/wallet-slots";
import { WalletConnect } from "@/components/WalletConnect";
import { TradingControl, TradingControlButton } from "@/components/TradingControl";
import { MENU, menuDestinationFor } from "@/lib/sections";
import { ThemeToggle } from "@/components/ThemeToggle";
import { supabase } from "@/integrations/supabase/client";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getStaffStatus } from "@/lib/admin.functions";
import { thinkTankReportsVisible } from "@/lib/think-tank-reports.functions";
import { readArtworkSettings } from "@/lib/site.functions";

const DEFAULT_ARTWORK = { enabled: true, visibility: 10, size: 100 };


export function TopNav() {
  const { user, ready } = useAuth();
  const pathname = useRouterState({ select: (router) => router.location.pathname });
  const currentDestination = menuDestinationFor(pathname);
  const [menu, setMenu] = useState(false);
  const [trading, setTrading] = useState(false);
  const [artwork, setArtwork] = useState(DEFAULT_ARTWORK);
  const [isArtworkAdmin, setIsArtworkAdmin] = useState(false);
  const [artworkError, setArtworkError] = useState("");
  const artworkSaveRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const drawerRef = useRef<HTMLElement | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  // The server decides staff status; the browser only reads the boolean.
  const staffFn = useServerFn(getStaffStatus);
  const reportsFn = useServerFn(thinkTankReportsVisible);
  const artworkFn = useServerFn(readArtworkSettings);
  const { data: staff } = useQuery({
    queryKey: ["staff-status", user?.id ?? null],
    queryFn: () => staffFn(),
    enabled: !!user,
    staleTime: 60_000,
  });
  const { data: reportsNav } = useQuery({
    queryKey: ["think-tank-reports-nav", user?.id ?? null],
    queryFn: () => reportsFn(),
    enabled: !!user,
    staleTime: 60_000,
  });

  useEffect(() => {
    let active = true;
    const load = async () => {
      const data = await artworkFn().catch(() => null);
      if (active && data) setArtwork({ enabled: data.enabled, visibility: data.visibility, size: data.size });
    };
    void load();
    return () => { active = false; };
  }, [artworkFn]);

  useEffect(() => {
    let active = true;
    setIsArtworkAdmin(false);
    if (user) {
      void supabase.from("user_roles").select("role").eq("user_id", user.id).eq("role", "admin").maybeSingle()
        .then(({ data, error }) => {
          if (active && !error) setIsArtworkAdmin(data?.role === "admin");
        });
    }
    return () => {
      active = false;
      if (artworkSaveRef.current) clearTimeout(artworkSaveRef.current);
    };
  }, [user?.id]);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset["pageArtwork"] = artwork.enabled ? "on" : "off";
    root.style.setProperty("--art-strength", `${artwork.visibility}%`);
    root.style.setProperty("--art-size", `${artwork.size}%`);
  }, [artwork]);

  function updateArtwork(next: typeof DEFAULT_ARTWORK) {
    if (!isArtworkAdmin) return;
    setArtwork(next);
    setArtworkError("");
    if (artworkSaveRef.current) clearTimeout(artworkSaveRef.current);
    artworkSaveRef.current = setTimeout(async () => {
      const { data, error } = await supabase.from("artwork_settings").update(next).eq("key", "page")
        .select("enabled, visibility, size").maybeSingle();
      if (error || !data) {
        setArtworkError("Could not save artwork settings.");
        const saved = await artworkFn().catch(() => null);
        if (saved) setArtwork({ enabled: saved.enabled, visibility: saved.visibility, size: saved.size });
      }
    }, 250);
  }

  // Signed-out visitors are sent to the wallet connect dialog instead of the
  // page, so they land on it once the wallet sign-in succeeds. Auth still
  // loading counts as signed out here; the connect flow forwards signed-in
  // visitors on their way anyway.
  function guardMenuItem(e: MouseEvent<HTMLAnchorElement>, to: string) {
    if (user || to === "/how-it-works") return;
    e.preventDefault();
    setMenu(false);
    requestWalletDialog(to);
  }


  // The trading controls window closes on a new page, on Escape and on a
  // press anywhere outside its button and itself.
  useEffect(() => { setTrading(false); }, [pathname]);
  useEffect(() => {
    if (!trading) return;
    const onDown = (e: PointerEvent) => {
      if (e.target instanceof Element && e.target.closest("[data-trading-control]")) return;
      setTrading(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setTrading(false); };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [trading]);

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
        node.querySelectorAll<HTMLElement>("button, a[href], input, select, textarea, [tabindex]:not([tabindex='-1'])"),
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
    <header data-site-header className="sticky top-0 z-40 border-b-2 border-line bg-paper">
      <div className="relative isolate overflow-hidden">
        {/* The TEMP Agency banner, faded behind the top bar on every page. */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 -z-10 bg-cover bg-[center_38%] opacity-25 dark:opacity-30"
          style={{ backgroundImage: "url(/header-banner.webp)" }}
        />
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-2 px-4">
        <Link
          to="/"
          className="shrink-0 font-display text-base font-extrabold uppercase tracking-tight [word-spacing:0.2em] sm:text-lg"
        >
          TEMP Agency
        </Link>

        <div className="flex items-center gap-1.5 sm:gap-2">
          {ready && !user && (
            <Link to="/signup" className="stencil hidden border-2 border-line bg-paper px-2 py-1 sm:inline-block">
              Sign up
            </Link>
          )}
          {user && <TradingControlButton open={trading} onToggle={() => setTrading((v) => !v)} />}
          <WalletConnect />

          <ThemeToggle />

          <button
            type="button"
            ref={menuButtonRef}
            onClick={() => { setTrading(false); setMenu(true); }}
            aria-haspopup="dialog"
            aria-expanded={menu}
            className="stencil border-2 border-line bg-ink px-2 py-2 text-[10px] text-background sm:px-3 sm:text-xs"
          >
            Menu
          </button>
        </div>
      </div>
      </div>
      {user && <TradingControl open={trading} onClose={() => setTrading(false)} />}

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
            className="h-dvh w-72 max-w-[85vw] overflow-y-auto border-l-2 border-line bg-paper p-4 pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(1rem+env(safe-area-inset-bottom))]"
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
                    onClick={(e) => {
                      guardMenuItem(e, item.to);
                      setMenu(false);
                    }}
                    aria-current={currentDestination === item.to ? "page" : undefined}
                    data-current={currentDestination === item.to ? "true" : undefined}
                    className="site-menu-link block px-3 py-3 font-display text-base font-bold uppercase"
                  >
                    {item.label}
                  </Link>
                </li>
              ))}
              {staff?.isStaff && (
                <li className="border-b-2 border-line-soft">
                  <Link to="/admin" onClick={() => setMenu(false)} aria-current={currentDestination === "/admin" ? "page" : undefined} data-current={currentDestination === "/admin" ? "true" : undefined} className="site-menu-link block px-3 py-3 font-display text-base font-bold uppercase">
                    Admin
                  </Link>
                </li>
              )}
              {user && reportsNav?.visible ? (
                <li className="border-b-2 border-line-soft">
                  <Link to="/think-tank-reports" onClick={() => setMenu(false)} aria-current={pathname === "/think-tank-reports" ? "page" : undefined} data-current={pathname === "/think-tank-reports" ? "true" : undefined} className="site-menu-link block px-3 py-3 font-display text-base font-bold uppercase">
                    Think Tank Cycle Reports
                  </Link>
                </li>
              ) : null}
            </ul>
            {isArtworkAdmin && <section aria-label="Background artwork" className="mt-6 border-t-2 border-line pt-4">
              <h2 className="stencil text-ink-muted">Background artwork</h2>
              <label className="mt-4 flex items-center gap-3 font-mono text-xs">
                <input
                  type="checkbox"
                  checked={artwork.enabled}
                  onChange={(e) => updateArtwork({ ...artwork, enabled: e.target.checked })}
                  className="h-4 w-4 accent-ink"
                />
                Show artwork
              </label>
              <label className="mt-5 block font-mono text-xs" htmlFor="artwork-visibility">
                Visibility <span className="float-right tabular-nums">{artwork.visibility}%</span>
              </label>
              <input
                id="artwork-visibility"
                type="range"
                min="0"
                max="30"
                step="1"
                value={artwork.visibility}
                disabled={!artwork.enabled}
                onChange={(e) => updateArtwork({ ...artwork, visibility: Number(e.target.value) })}
                className="mt-2 w-full accent-ink disabled:opacity-40"
              />
              <label className="mt-4 block font-mono text-xs" htmlFor="artwork-size">
                Size <span className="float-right tabular-nums">{artwork.size}%</span>
              </label>
              <input
                id="artwork-size"
                type="range"
                min="60"
                max="100"
                step="1"
                value={artwork.size}
                disabled={!artwork.enabled}
                onChange={(e) => updateArtwork({ ...artwork, size: Number(e.target.value) })}
                className="mt-2 w-full accent-ink disabled:opacity-40"
              />
              {artworkError && <p role="alert" className="mt-3 font-mono text-xs text-tie">{artworkError}</p>}
            </section>}
          </nav>
        </div>
      )}
    </header>
  );
}
