import { Link, useRouterState } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ASSET_GROUPS } from "@/domain/asset-groups";
import { strategyMenuSections, strategyTabLabel } from "@/domain/strategy-sources";
import { venueSelectedClass } from "@/lib/venue-style";
import { cn } from "@/lib/utils";

/** Kraken purple, Robinhood yellow, neutral ink for sources with no venue. */
function sourceClass(venue: string | null): string {
  return venue ? venueSelectedClass(venue) : "bg-paper text-ink";
}

/**
 * The Strategy tab opens a menu of strategy sources instead of a page. Built
 * from the registry: a new source appears here on its own. Tap or keyboard;
 * closes on outside tap or Escape.
 */
export function StrategyMenuTab({ className }: { className: string }) {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const active = path === "/strategy" || path.startsWith("/strategy/");
  const current = path.replace(/\/$/, "");
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        aria-current={active ? "page" : undefined}
        className={cn(className, "gap-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring")}
      >
        {strategyTabLabel(path)}
        <ChevronDown aria-hidden className="h-3.5 w-3.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        collisionPadding={12}
        className="max-h-[min(80vh,36rem)] w-[min(18rem,calc(100vw-1.5rem))] overflow-y-auto rounded-none border-2 border-line bg-paper p-1"
      >
        {strategyMenuSections(ASSET_GROUPS).map((g) => (
          <DropdownMenuGroup key={g.id} aria-label={g.label} className="mb-1 last:mb-0">
            <DropdownMenuLabel className="stencil px-1 pb-1 pt-1.5 text-[10px] text-ink-muted">{g.label}</DropdownMenuLabel>
            {g.sources.map((s) => {
              const here = current === `/strategy/${s.id}`;
              return (
                <DropdownMenuItem key={s.id} asChild className="rounded-none p-0 focus:bg-transparent">
                  <Link
                    to="/strategy/$source"
                    params={{ source: s.id }}
                    aria-current={here ? "page" : undefined}
                    className={cn(
                      "stencil mb-1 flex min-h-11 w-full items-center justify-between border-2 border-line px-3 py-2 text-xs focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring data-[highlighted]:underline",
                      sourceClass(s.venue),
                    )}
                  >
                    {s.label}
                    {here && <span aria-hidden>●</span>}
                  </Link>
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuGroup>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
