import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu";
import { Link, useRouterState } from "@tanstack/react-router";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useIsMobile } from "@/hooks/use-mobile";
import { strategyMenu, strategyPageOf, strategyTabLabel, type MenuCategory, type MenuVenue } from "@/domain/strategy-sources";
import { SIGNALS_LABEL, SIGNALS_PATH } from "@/domain/signal-access";
import { venueTabClass } from "@/lib/venue-style";
import { cn } from "@/lib/utils";

const ITEM =
  "stencil mb-1 flex min-h-11 w-full cursor-pointer select-none items-center justify-between gap-2 border-2 border-line px-3 py-2 text-left text-xs outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring data-[highlighted]:underline data-[state=open]:underline";

const PANEL =
  "max-h-[min(80vh,36rem)] w-[min(18rem,calc(100vw-1.5rem))] overflow-y-auto rounded-none border-2 border-line bg-paper p-1 text-ink";

/** Venue colour for an exchange; neutral ink for User data. */
function venueClass(colour: MenuVenue["colour"]): string {
  return venueTabClass(colour);
}

function categoryClass(v: MenuVenue, c: MenuCategory): string {
  return c.available ? venueClass(v.colour) : "bg-sunk text-ink-muted";
}

function Dot({ on }: { on: boolean }) {
  return on ? <span aria-hidden>●</span> : null;
}

function CategoryLink({ v, c, here }: { v: MenuVenue; c: MenuCategory; here: boolean }) {
  return (
    <DropdownMenuItem asChild className="rounded-none p-0 focus:bg-transparent">
      <Link
        to="/strategy/$venue/$category"
        params={{ venue: v.id, category: c.id }}
        aria-current={here ? "page" : undefined}
        className={cn(ITEM, categoryClass(v, c))}
      >
        <span className="flex flex-col">
          <span>{c.label}</span>
          {c.note && <span className="font-mono text-[10px] normal-case">{c.note}</span>}
        </span>
        <Dot on={here} />
      </Link>
    </DropdownMenuItem>
  );
}

/** Fifth entry: market reviews and incoming signals, neutral ink (no venue). */
function SignalsLink({ here }: { here: boolean }) {
  return (
    <DropdownMenuItem asChild className="rounded-none p-0 focus:bg-transparent">
      <Link to="/strategy/signals" aria-current={here ? "page" : undefined} className={cn(ITEM, "mb-0", venueTabClass(null))}>
        {SIGNALS_LABEL}
        <Dot on={here} />
      </Link>
    </DropdownMenuItem>
  );
}

/**
 * The Strategy tab opens a menu of venues; each venue opens its categories
 * (a flyout on wider screens, an in-place list with a Back row on phones).
 * Both levels come from the registry in `strategy-sources.ts`. Tap or
 * keyboard; closes on outside tap or Escape.
 */
export function StrategyMenuTab({ className, idleClassName }: { className: string; idleClassName: string }) {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const active = path === "/strategy" || path.startsWith("/strategy/");
  const here = strategyPageOf(path);
  const isMobile = useIsMobile();
  const menu = strategyMenu();
  const selectedVenue = menu.find((v) => v.id === here?.venue) ?? null;
  const tone = active ? cn("border-line", venueTabClass(selectedVenue?.colour ?? null)) : idleClassName;
  const [open, setOpen] = useState(false);
  const [drill, setDrill] = useState<string | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  // After drilling in or back, keep keyboard focus inside the menu.
  useEffect(() => {
    if (!open || !isMobile) return;
    const first = contentRef.current?.querySelector<HTMLElement>("[role=menuitem]");
    first?.focus();
  }, [drill, open, isMobile]);

  const drilled = menu.find((v) => v.id === drill) ?? null;
  const onSignals = path.replace(/\/+$/, "") === SIGNALS_PATH;

  return (
    <DropdownMenu
      modal={false}
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setDrill(null);
      }}
    >
      <DropdownMenuTrigger
        aria-current={active ? "page" : undefined}
        data-venue={active ? (selectedVenue?.id ?? undefined) : undefined}
        className={cn(className, tone, "max-w-full gap-1.5 whitespace-normal text-left outline-none focus-visible:ring-2 focus-visible:ring-ring sm:whitespace-nowrap")}
      >
        {strategyTabLabel(path)}
        <ChevronDown aria-hidden className="h-3.5 w-3.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent ref={contentRef} align="start" collisionPadding={12} className={PANEL} aria-label="Strategy venues">
        {isMobile ? (
          drilled ? (
            <div role="group" aria-label={`${drilled.label} categories`}>
              <DropdownMenuItem
                className="rounded-none p-0 focus:bg-transparent"
                onSelect={(e) => {
                  e.preventDefault();
                  setDrill(null);
                }}
              >
                <span className={cn(ITEM, "justify-start bg-paper text-ink")}>‹ Back</span>
              </DropdownMenuItem>
              <p className="stencil px-1 pb-1 pt-1.5 text-[10px] text-ink-muted">{drilled.label}</p>
              {drilled.categories.map((c) => (
                <CategoryLink key={c.id} v={drilled} c={c} here={here?.venue === drilled.id && here.category === c.id} />
              ))}
            </div>
          ) : (
            menu.map((v) => (
              <DropdownMenuItem
                key={v.id}
                className="rounded-none p-0 focus:bg-transparent"
                aria-haspopup="menu"
                onSelect={(e) => {
                  e.preventDefault();
                  setDrill(v.id);
                }}
              >
                <span className={cn(ITEM, venueClass(v.colour))}>
                  {v.label}
                  <span className="flex items-center gap-1">
                    <Dot on={here?.venue === v.id} />
                    <ChevronRight aria-hidden className="h-3.5 w-3.5" />
                  </span>
                </span>
              </DropdownMenuItem>
            )).concat(<SignalsLink key="signals" here={onSignals} />)
          )
        ) : (
          menu.map((v) => (
            <DropdownMenuPrimitive.Sub key={v.id}>
              <DropdownMenuPrimitive.SubTrigger className={cn(ITEM, venueClass(v.colour))}>
                {v.label}
                <span className="flex items-center gap-1">
                  <Dot on={here?.venue === v.id} />
                  <ChevronRight aria-hidden className="h-3.5 w-3.5" />
                </span>
              </DropdownMenuPrimitive.SubTrigger>
              <DropdownMenuPrimitive.Portal>
                <DropdownMenuPrimitive.SubContent
                  sideOffset={4}
                  collisionPadding={12}
                  aria-label={`${v.label} categories`}
                  className={cn(PANEL, "z-50")}
                >
                  {v.categories.map((c) => (
                    <CategoryLink key={c.id} v={v} c={c} here={here?.venue === v.id && here.category === c.id} />
                  ))}
                </DropdownMenuPrimitive.SubContent>
              </DropdownMenuPrimitive.Portal>
            </DropdownMenuPrimitive.Sub>
          )).concat(<SignalsLink key="signals" here={onSignals} />)
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
