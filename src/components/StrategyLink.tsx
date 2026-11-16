import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { DEFAULT_STRATEGY_PAGE, pageForStrategy, type StrategyPage } from "@/domain/strategy-sources";
import { armedStrategy, useStrategies } from "@/lib/strategies";

/**
 * A link to the Strategy page that goes straight to the right venue and
 * category: the page of the armed strategy, or Kraken (API) · Crypto when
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
  const params = { venue: target.venue, category: target.category };
  const rest = { ...(className ? { className } : {}), ...(onClick ? { onClick } : {}) };
  if (target.hash) {
    return (
      <Link to="/strategy/$venue/$category" params={params} hash={target.hash} {...rest}>
        {children}
      </Link>
    );
  }
  return (
    <Link to="/strategy/$venue/$category" params={params} {...rest}>
      {children}
    </Link>
  );
}
