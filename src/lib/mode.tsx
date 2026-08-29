import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

export type BookMode = "demo" | "live";

const STORAGE_KEY = "tempagency.book-mode";

interface ModeContextValue {
  mode: BookMode;
  setMode: (mode: BookMode) => void;
}

const ModeContext = createContext<ModeContextValue>({ mode: "demo", setMode: () => {} });

export function ModeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<BookMode>("demo");

  useEffect(() => {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === "demo" || stored === "live") setModeState(stored);
  }, []);

  const setMode = (next: BookMode) => {
    setModeState(next);
    window.localStorage.setItem(STORAGE_KEY, next);
  };

  return <ModeContext.Provider value={{ mode, setMode }}>{children}</ModeContext.Provider>;
}

export function useBookMode() {
  return useContext(ModeContext);
}
