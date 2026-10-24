import { useId, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";

import glossaryMd from "@/content/trading-glossary.md?raw";
import { findTerm, parseGlossary, termIn, tooltipText } from "@/domain/glossary";

const GLOSSARY = parseGlossary(glossaryMd);

/**
 * A term with an inline "?" that explains it from the trading glossary. Tap or
 * focus to open, Escape or tap again to close. Unknown terms render plain text.
 */
export function Term({ name, children }: { name: string; children?: ReactNode }) {
  const t = findTerm(GLOSSARY, name);
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!t) return <>{children ?? name}</>;
  return (
    <span className="relative inline-flex items-baseline gap-0.5">
      {children ?? name}
      <button
        type="button"
        aria-label={`What is ${t.term}?`}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}
        onBlur={() => setOpen(false)}
        className="ml-0.5 inline-flex h-4 w-4 items-center justify-center border border-line bg-paper font-mono text-[9px] leading-none"
      >
        ?
      </button>
      {open && (
        <span id={id} role="tooltip" className="absolute left-0 top-full z-30 mt-1 w-64 max-w-[80vw] border-2 border-line bg-raised p-2 text-left font-sans text-[11px] normal-case leading-snug tracking-normal text-ink shadow-[3px_3px_0_var(--line)]">
          <span className="stencil block text-[10px]">{t.term}</span>
          <span className="mt-1 block">{tooltipText(t)}</span>
          <Link to="/glossary" search={{ q: t.term }} className="mt-1 block underline" onMouseDown={(e) => e.preventDefault()}>
            Glossary
          </Link>
        </span>
      )}
    </span>
  );
}

/** App copy with a "?" for the first glossary term it mentions, or plain text when it mentions none. */
export function Glossed({ text }: { text: string }) {
  const t = termIn(GLOSSARY, text);
  return t ? <Term name={t.term}>{text}</Term> : <>{text}</>;
}
