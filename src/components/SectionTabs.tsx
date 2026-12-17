import { Link, useRouterState } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { SECTIONS, visibleTabs, type SectionKey } from "@/lib/sections";
import { StrategyMenuTab } from "@/components/StrategyMenuTab";
import { HowItWorksMenu } from "@/components/HowItWorksMenu";
import { getStaffStatus } from "@/lib/admin.functions";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";

/**
 * The tab bar on top of every page that belongs to a menu section. On a phone
 * the tabs wrap into rows of chips, so every tab is in sight; from the small
 * breakpoint up they are one strip of tabs.
 */
export function SectionTabs({ section }: { section: SectionKey }) {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const { user } = useAuth();
  const staffFn = useServerFn(getStaffStatus);
  const { data: staff } = useQuery({
    queryKey: ["staff-status", user?.id ?? null],
    queryFn: () => staffFn(),
    enabled: !!user,
    staleTime: 60_000,
  });
  const { title } = SECTIONS[section];
  const tabs = visibleTabs(section, staff?.role ?? null);

  if (section === "how") return <HowItWorksMenu />;

  return (
    <nav
      aria-label={title}
      className="mb-5 sm:-mx-4 sm:overflow-x-auto sm:border-b-2 sm:border-line sm:px-4"
    >
      <ul className="flex flex-wrap justify-center gap-1.5 sm:min-w-full sm:flex-nowrap sm:justify-center sm:gap-1">
        {tabs.map((tab) => {
          const active = tab.menu ? path === tab.to || path.startsWith(`${tab.to}/`) : path === tab.to;
          const shape =
            "stencil flex min-h-11 items-center whitespace-nowrap border-2 px-3 py-2 text-[11px] sm:min-h-0 sm:-mb-[2px] sm:border-b-0 sm:text-xs";
          const idle = "border-line-soft text-ink-muted hover:text-ink sm:border-transparent";
          const className = cn(shape, active ? "border-line accent-fill" : idle);
          return (
            <li key={tab.to}>
              {tab.menu === "strategy-sources" ? (
                // The Strategy tab's fill is the selected venue's colour, never the generic lime.
                <StrategyMenuTab className={shape} idleClassName={idle} />
              ) : (
                <Link to={tab.to} aria-current={active ? "page" : undefined} className={className}>
                  {tab.label}
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
