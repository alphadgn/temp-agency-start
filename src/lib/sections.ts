import { canAccessDailyRiskReview, type StaffRole } from "@/domain/admin";

/**
 * The menu, as five pages with tabs. Each tab is its own route; a page is the
 * group of tabs that share a bar. The first tab is where the menu item goes.
 */

export type SectionKey = "how" | "temps" | "jobs" | "agency";

export interface Tab {
  readonly label: string;
  readonly to: string;
  /** Opens a menu instead of navigating; its items come from a registry. */
  readonly menu?: "strategy-sources";
  /** Visible only to admin and super_admin. */
  readonly adminOnly?: boolean;
}

export const SECTIONS: Record<
  SectionKey,
  { readonly title: string; readonly tabs: readonly Tab[] }
> = {
  how: {
    title: "How it works",
    tabs: [
      { label: "How it works", to: "/how-it-works" },
      { label: "Tutorial paper trade", to: "/tutorial/paper" },
      { label: "Tutorial live", to: "/tutorial/live" },
      { label: "Glossary", to: "/glossary" },
      { label: "Risk", to: "/risk" },
    ],
  },
  temps: {
    title: "TEMPs",
    tabs: [
      { label: "Your TEMPs", to: "/hire" },
      { label: "Hires", to: "/hires" },
      { label: "Collection", to: "/collection" },
    ],
  },
  jobs: {
    title: "Jobs",
    tabs: [
      { label: "Job board", to: "/jobs" },
      { label: "Training", to: "/training" },
      { label: "Employment Record", to: "/performance" },
      { label: "Competition", to: "/competition" },
      { label: "Account boards", to: "/boards" },
    ],
  },
  agency: {
    title: "Agency",
    tabs: [
      { label: "My desk", to: "/dashboard" },
      { label: "Trading Configuration", to: "/live-trading" },
      { label: "Strategy", to: "/strategy", menu: "strategy-sources" },
      { label: "The Floor", to: "/floor" },
      { label: "Trading Roadmap", to: "/trading-roadmap" },
      { label: "Agent Registration", to: "/agent-registration" },
      { label: "Agency Settings", to: "/agency" },
    ],
  },
};

export const MENU: readonly Tab[] = [
  { label: "How it works", to: "/how-it-works" },
  { label: "Agency", to: "/dashboard" },
  { label: "TEMPs", to: "/hire" },
  { label: "Jobs", to: "/jobs" },
  { label: "Profile", to: "/profile" },
];

/** Resolve section tabs and nested detail pages to their top-level menu destination. */
export function menuDestinationFor(pathname: string): string | null {
  const path = pathname.replace(/\/+$/, "") || "/";
  const within = (base: string) => path === base || path.startsWith(`${base}/`);
  if (within("/admin")) return "/admin";
  if (within("/profile")) return "/profile";
  if (within("/temps")) return "/hire";
  for (const [key, section] of Object.entries(SECTIONS)) {
    if (section.tabs.some((tab) => within(tab.to))) {
      return key === "how" ? "/how-it-works" : key === "agency" ? "/dashboard" : key === "temps" ? "/hire" : "/jobs";
    }
  }
  return null;
}

/** Section tabs visible to the given staff role (adminOnly tabs require admin or super_admin). */
export function visibleTabs(section: SectionKey, role: StaffRole | null): readonly Tab[] {
  return SECTIONS[section].tabs.filter((tab) => !tab.adminOnly || canAccessDailyRiskReview(role));
}
