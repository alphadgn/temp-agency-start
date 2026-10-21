import { useCallback, useRef, useState, type ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

/**
 * In-app confirmation. Replaces window.confirm, which wallet in-app browsers
 * block or answer "no" silently. Fits the phone screen and safe areas.
 */
export type ConfirmOptions = {
  title: string;
  /** What will happen, the target, the reason: one line each. */
  lines?: readonly string[];
  confirmLabel?: string;
  cancelLabel?: string;
};

export function useConfirm(): [(o: ConfirmOptions) => Promise<boolean>, ReactNode] {
  const [opts, setOpts] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<((v: boolean) => void) | null>(null);
  const ask = useCallback(
    (o: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        resolver.current?.(false);
        resolver.current = resolve;
        setOpts(o);
      }),
    [],
  );
  const settle = (v: boolean) => {
    resolver.current?.(v);
    resolver.current = null;
    setOpts(null);
  };
  const node = (
    <AlertDialog open={opts !== null} onOpenChange={(o) => { if (!o) settle(false); }}>
      <AlertDialogContent className="z-[80] max-h-[calc(100dvh-2rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] w-[calc(100%-2rem)] overflow-y-auto rounded-none border-2 border-line bg-bg-raised">
        <AlertDialogHeader>
          <AlertDialogTitle className="text-left">{opts?.title}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-1 text-left font-mono text-sm break-words text-ink-muted">
              {opts?.lines?.map((l, i) => <p key={i}>{l}</p>)}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2">
          <AlertDialogCancel className="stencil mt-0 min-h-11 rounded-none border-2 border-line" onClick={() => settle(false)}>{opts?.cancelLabel ?? "Cancel"}</AlertDialogCancel>
          <AlertDialogAction className="stencil min-h-11 rounded-none border-2 border-line bg-lime hover:bg-lime" style={{ color: "var(--fg)" }} onClick={() => settle(true)}>
            {opts?.confirmLabel ?? "Confirm"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  return [ask, node];
}
