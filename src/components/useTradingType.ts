import { useEffect, useState } from "react";

import {
  DEFAULT_TRADING_TYPE_FILTER,
  parseTradingTypeFilter,
  type TradingTypeFilter,
} from "@/domain/trading-type";

const KEY = "ta-trading-type";
const RESIDENCE_KEY = "ta-declared-residence";

const typeListeners = new Set<() => void>();
const residenceListeners = new Set<() => void>();

function readFilter(): TradingTypeFilter {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? parseTradingTypeFilter(JSON.parse(raw)) : DEFAULT_TRADING_TYPE_FILTER;
  } catch {
    return DEFAULT_TRADING_TYPE_FILTER;
  }
}

function readResidence(): string | null {
  try {
    const raw = localStorage.getItem(RESIDENCE_KEY);
    return raw && raw !== "none" ? raw : null;
  } catch {
    return null;
  }
}

/** The same selection on every strategy surface. Stored in this browser, not on the account. */
export function useTradingTypeFilter(): [TradingTypeFilter, (next: TradingTypeFilter) => void] {
  const [filter, setFilter] = useState<TradingTypeFilter>(DEFAULT_TRADING_TYPE_FILTER);
  useEffect(() => {
    const sync = () => setFilter(readFilter());
    sync();
    typeListeners.add(sync);
    return () => {
      typeListeners.delete(sync);
    };
  }, []);
  const update = (next: TradingTypeFilter) => {
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      /* private mode */
    }
    typeListeners.forEach((fn) => fn());
  };
  return [filter, update];
}

export function useDeclaredResidence(): [string | null, (next: string | null) => void] {
  const [residence, setResidence] = useState<string | null>(null);
  useEffect(() => {
    const sync = () => setResidence(readResidence());
    sync();
    residenceListeners.add(sync);
    return () => {
      residenceListeners.delete(sync);
    };
  }, []);
  const update = (next: string | null) => {
    try {
      localStorage.setItem(RESIDENCE_KEY, next ?? "none");
    } catch {
      /* private mode */
    }
    residenceListeners.forEach((fn) => fn());
  };
  return [residence, update];
}
