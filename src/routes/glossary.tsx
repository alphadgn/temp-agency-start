import { createFileRoute } from "@tanstack/react-router";
import { useMemo } from "react";
import { z } from "zod";

import glossaryMd from "@/content/trading-glossary.md?raw";
import { parseGlossary, searchGlossary } from "@/domain/glossary";
import { SectionTabs } from "@/components/SectionTabs";

const GLOSSARY = parseGlossary(glossaryMd);

export const Route = createFileRoute("/glossary")({
  validateSearch: z.object({ q: z.string().max(80).optional() }),
  head: () => ({
    meta: [
      { title: "Trading glossary: TEMP Agency" },
      { name: "description", content: "Every trading term the strategies use, with a plain definition, an example, whether the app can compute it from free data, and its sources." },
      { property: "og:title", content: "Trading glossary: TEMP Agency" },
      { property: "og:description", content: "Searchable trading terms by category, from support and resistance to Kalshi fees, with sources." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: GlossaryPage,
});

function GlossaryPage() {
  const { q = "" } = Route.useSearch();
  const navigate = Route.useNavigate();
  const hits = useMemo(() => searchGlossary(GLOSSARY, q), [q]);
  const byCat = GLOSSARY.categories.map((c) => [c, hits.filter((t) => t.category === c)] as const).filter(([, ts]) => ts.length > 0);
  return (
    <main className="mx-auto max-w-4xl px-4 py-6">
      <SectionTabs section="how" />
      <h1 className="text-3xl">Trading glossary</h1>
      <p className="mt-2 max-w-2xl text-sm text-ink-muted">
        The terms the strategies and rule checks use. "Calc" says whether the app can compute it from free public data. Market-integrity terms are listed so the app can detect and avoid manipulated conditions; they are never strategies to run.
      </p>
      <label className="mt-4 block">
        <span className="stencil text-xs text-ink-muted">Search</span>
        <input
          type="search"
          value={q}
          onChange={(e) => void navigate({ search: { q: e.target.value || undefined }, replace: true })}
          placeholder="RSI, funding, Kelly…"
          className="mt-1 block min-h-11 w-full border-2 border-line bg-paper px-3 font-mono text-sm"
        />
      </label>
      <p className="mt-2 font-mono text-xs text-ink-muted">{hits.length} of {GLOSSARY.terms.length} terms</p>
      {byCat.map(([cat, ts]) => (
        <section key={cat} className="mt-6">
          <h2 className="text-xl">{cat}</h2>
          <dl className="mt-2 space-y-3">
            {ts.map((t) => (
              <div key={t.term} id={t.term.toLowerCase().replace(/[^a-z0-9]+/g, "-")} className="panel p-3">
                <dt className="stencil text-sm">{t.term}</dt>
                <dd className="mt-1 text-sm">
                  {t.def ? (
                    <>
                      <p>{t.def}</p>
                      {t.use && <p className="mt-1 text-ink-muted"><span className="stencil text-[10px]">Use</span> {t.use}</p>}
                      {t.calc && <p className="mt-1 text-ink-muted"><span className="stencil text-[10px]">Calc</span> {t.calc}</p>}
                    </>
                  ) : (
                    <p>{t.body.replace(/\s*Src: .*$/, "")}</p>
                  )}
                  {t.sources.length > 0 && (
                    <p className="mt-1 font-mono text-[11px] text-ink-faint">
                      Sources:{" "}
                      {t.sources.map((s, i) => (
                        <span key={s}>
                          {i > 0 && ", "}
                          {GLOSSARY.sources[s] ? <a href={GLOSSARY.sources[s]} target="_blank" rel="noopener noreferrer" className="underline">{s}</a> : s}
                        </span>
                      ))}
                    </p>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      {!q && (
        // Hidden from display by the founder; the table and the signals module stay in the build.
        <section hidden className="mt-8">
          <h2 className="text-xl">Signals the app could compute today</h2>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[36rem] font-mono text-[11px]">
              <thead>
                <tr className="border-b-2 border-line text-left"><th className="py-1 pr-2">Signal</th><th className="py-1 pr-2">Formula</th><th className="py-1">Data</th></tr>
              </thead>
              <tbody>
                {GLOSSARY.signals.map((s) => (
                  <tr key={s.signal} className="border-b border-line-soft"><td className="py-1 pr-2">{s.signal}</td><td className="py-1 pr-2">{s.formula}</td><td className="py-1">{s.data}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </main>
  );
}
