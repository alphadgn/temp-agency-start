import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { adminRuleBooks } from "@/lib/rule-books.functions";

/** SUPER ADMIN only. The server function checks the role again. */
export function RuleBooksAdmin() {
  const read = useServerFn(adminRuleBooks);
  const q = useQuery({ queryKey: ["admin-rule-books"], queryFn: () => read() });
  const [open, setOpen] = useState("researcher");
  if (q.isLoading) return <p className="font-mono text-xs text-ink-muted">Reading rule books.</p>;
  if (q.isError) return <p className="font-mono text-xs">Rule books could not be read.</p>;
  const data = q.data;
  if (!data) return null;
  return (
    <section>
      <h2 className="text-xl">Rule Books</h2>
      <p className="mt-1 max-w-3xl text-sm text-ink-muted">
        Super admin only. Holders do not see this section. The books are Researcher, Fact Checker,
        QC, Chief of Staff, Senior Technical Analyst 1, and Senior Technical Advisor. The Researcher
        book is the standing reporting standard ({data.standardId}, availability verified {data.verifiedOn}).
        Nothing here places, approves or cancels a trade.
      </p>
      <ul className="mt-4 space-y-3">
        {data.books.map((book) => (
          <li key={book.id} className="border-2 border-line bg-bg-raised">
            <button
              type="button"
              className="min-h-11 w-full px-3 py-2 text-left"
              aria-expanded={open === book.id}
              onClick={() => setOpen(open === book.id ? "" : book.id)}
            >
              <span className="font-bold">{book.title}</span>
              <span className="ml-2 font-mono text-xs text-ink-muted">
                {book.written ? "written" : "not written"}
              </span>
            </button>
            {open === book.id && (
              <div className="border-t-2 border-line px-3 py-3">
                {book.body ? (
                  <pre className="max-h-[32rem] overflow-auto whitespace-pre-wrap font-mono text-[11px]">
                    {book.body}
                  </pre>
                ) : (
                  <p className="text-sm">
                    Not written yet. This is the home for the {book.title} rulebook.
                  </p>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      <h3 className="mt-6 text-lg">Researcher indicator availability</h3>
      <p className="mt-1 max-w-3xl text-sm text-ink-muted">
        A row marked not verified is reported as unavailable and is never claimed checked. Coinglass
        rows stay that way until a key exists and a read is verified.
      </p>
      <ul className="mt-3 space-y-2">
        {data.indicators.map((item) => (
          <li key={item.id} className="border border-line p-2 font-mono text-[11px]">
            <p className="font-bold">
              {item.group} · {item.label} · {item.cadence} ·{" "}
              {item.verified ? "verified" : "not verified"}
            </p>
            <p>Feed: {item.feed}</p>
            <p>{item.methodology}</p>
            <p>Update: {item.updateFrequency}</p>
            <p>Coverage: {item.coverage}</p>
            {item.unavailableReason && <p>{item.unavailableReason}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}
