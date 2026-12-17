import { Link, useRouterState } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const ITEMS = [
  { label: "How it works (Overview)", to: "/how-it-works" },
  { label: "Tutorial for paper trade", to: "/tutorial/paper" },
  { label: "Tutorial for live", to: "/tutorial/live" },
  { label: "Trading roadmap", to: "/trading-roadmap" },
  { label: "Glossary", to: "/glossary" },
  { label: "Risks", to: "/risk" },
] as const;

export function HowItWorksMenu() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  return (
    <nav aria-label="How it works" className="mb-5 flex justify-center">
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger className="stencil accent-fill flex min-h-11 items-center gap-2 border-2 border-line px-4 py-3 text-xs focus-visible:ring-2 focus-visible:ring-ring">
          How it works
          <ChevronDown aria-hidden className="h-4 w-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="center"
          collisionPadding={12}
          aria-label="How it works pages"
          className="w-[min(19rem,calc(100vw-1.5rem))] rounded-none border-2 border-line bg-paper p-1 text-ink"
        >
          {ITEMS.map((item) => (
            <DropdownMenuItem key={item.to} asChild className="min-h-11 rounded-none px-3 py-3 font-mono text-xs">
              <Link to={item.to} aria-current={path === item.to ? "page" : undefined} className="flex justify-between gap-3">
                {item.label}
                {path === item.to && <span aria-hidden>●</span>}
              </Link>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </nav>
  );
}