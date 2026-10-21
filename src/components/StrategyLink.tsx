import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { DEFAULT_STRATEGY_SOURCE, sourceIdForStrategy } from "@/domain/strategy-sources";
import { armedStrategy, useStrategies } from "@/lib/strategies";

/**
 * A link to the Strategy page that goes straight to the right source: the
 * page of the armed strategy, or the first source when nothing is armed.
 */
export function StrategyLink({
  children,
  className,
  source,
  onClick,
}: {
  children: ReactNode;
  className?: string;
  /** Force a source page (e.g. the builder) instead of the armed strategy's. */
  source?: string;
  onClick?: () => void;
}) {
  const strategies = useStrategies();
  const armed = armedStrategy(strategies.data);
  const id = source ?? (armed ? sourceIdForStrategy(armed) : DEFAULT_STRATEGY_SOURCE);
  return (
    <Link to="/strategy/$source" params={{ source: id }} className={className} onClick={onClick}>
      {children}
    </Link>
  );
}
