import { Link, useRouterState } from "@tanstack/react-router";

import { SECTIONS, type SectionKey } from "@/lib/sections";
import { cn } from "@/lib/utils";

/** The tab bar on top of every page that belongs to a menu section. */
export function SectionTabs({ section }: { section: SectionKey }) {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const { title, tabs } = SECTIONS[section];

  return (
    <nav aria-label={title} className="-mx-4 mb-5 overflow-x-auto border-b-2 border-line px-4">
      <ul className="flex min-w-max gap-1">
        {tabs.map((tab) => {
          const active = path === tab.to;
          return (
            <li key={tab.to}>
              <Link
                to={tab.to}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "stencil -mb-[2px] block border-2 border-b-0 px-3 py-2 text-[11px] sm:text-xs",
                  active
                    ? "border-line bg-lime text-ink"
                    : "border-transparent text-ink-muted hover:text-ink",
                )}
              >
                {tab.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
