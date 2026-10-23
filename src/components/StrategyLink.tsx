import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { DEFAULT_STRATEGY_PAGE, pageForStrategy, type StrategyPage } from "@/domain/strategy-sources";
import { armedStrategy, useStrategies } from "@/lib/strategies";

/**
 * A link to the Strategy page that goes straight to the right venue and
 * category: the page of the armed strategy, or Kraken CLI · Crypto when
 * nothing is armed.
 */
export function StrategyLink({
  children,
  className,
  page,
  onClick,
}: {
  children: ReactNode;
  className?: string;
  /** Force a page (e.g. the builder) instead of the armed strategy's. */
  page?: StrategyPage;
  onClick?: () => void;
}) {
  const strategies = useStrategies();
  const armed = armedStrategy(strategies.data);
  const target = page ?? (armed ? pageForStrategy(armed) : DEFAULT_STRATEGY_PAGE);
  return (
    <Link
      to="/strategy/$venue/$category"
      params={{ venue: target.venue, category: target.category }}
      {...(target.hash ? { hash: target.hash } : {})}
      className={className}
      onClick={onClick}
    >
      {children}
    </Link>
  );
}
