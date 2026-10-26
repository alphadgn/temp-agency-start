import { createFileRoute, Link } from "@tanstack/react-router";
import { DESK_BRIEF, DESK_RANK_FLOOR } from "@/domain/desks";
import { DESK_TITLE, RANK_ORDER, RANK_TITLE, type Desk } from "@/domain/events";
import { SectionTabs } from "@/components/SectionTabs";

export const Route = createFileRoute("/how-it-works")({
  head: () => ({
    meta: [
      { title: "How it works: TEMP Agency" },
      {
        name: "description",
        content:
          "What is a TEMP? The six ranks and five desks, how XP is earned, the append-only record, what the work is, and why the app can never move funds.",
      },
      { property: "og:title", content: "How it works: TEMP Agency" },
      {
        property: "og:description",
        content:
          "The long explanation: career, the record, the work, and what stops a bad trade.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: HowItWorksPage,
});

const DESKS: readonly Desk[] = ["research", "research_ii", "training", "copilot", "floor"];

function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="mt-10 max-w-3xl scroll-mt-20">
      <h2 className="text-xl">{title}</h2>
      <div className="mt-3 space-y-3 text-sm leading-relaxed">{children}</div>
    </section>
  );
}

function HowItWorksPage() {
  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <SectionTabs section="how" />
      <h1 className="text-2xl">How it works</h1>
      <p className="mt-2 max-w-3xl text-sm">
        This page is the long version. Everything the rest of the app shows is folded from the same
        record described here.
      </p>

      <nav aria-label="On this page" className="mt-5 max-w-3xl border-2 border-line bg-paper p-3">
        <ul className="grid grid-cols-1 gap-1 font-mono text-xs sm:grid-cols-2">
          {[
            ["what-a-temp-is", "What is a TEMP?"],
            ["the-ladder", "The ladder and the desks"],
            ["xp", "How XP is earned"],
            ["record", "The append-only record"],
            ["desk", "What the work actually is"],
            ["no-funds", "Why the app cannot move funds"],
            ["risk", "Risk: what stops a bad trade"],
          ].map(([id, label]) => (
            <li key={id}>
              <a href={`#${id}`} className="underline">
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <Section id="what-a-temp-is" title="What is a TEMP?">
        <p>
          A TEMP is a digital worker you own. There are 2,222 of them and each one is an NFT. You
          are its holder: you hire it onto your roster, give it assignments, and it works shifts on
          prediction markets at Polymarket. It punches in, forms views on questions, records a
          decision on each one, and: once it has earned the rank: places orders you have
          authorised.
        </p>
        <p>
          The thing being sold is not a return. It is a work record: every shift, every decision,
          every stand-aside and every supervisor verdict is written down and can be read back.
        </p>
      </Section>

      <Section id="the-ladder" title="The ladder and the desks">
        <p>Six rungs, in order:</p>
        <ol className="border-2 border-line bg-paper">
          {RANK_ORDER.map((rank, i) => (
            <li
              key={rank}
              className="flex gap-3 border-b-2 border-line-soft px-3 py-2 last:border-b-0"
            >
              <span className="font-mono text-xs text-ink-faint">L{i + 1}</span>
              <span className="font-mono text-sm">{RANK_TITLE[rank]}</span>
            </li>
          ))}
        </ol>
        <p>
          Five desks. A TEMP may only work a desk its rank has reached; The Floor is the
          destination.
        </p>
        <div className="border-2 border-line bg-line">
          <div className="grid grid-cols-1 gap-[2px]">
            {DESKS.map((desk) => (
              <div key={desk} className="bg-paper p-3">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="font-display text-base font-bold uppercase tracking-tight">
                    {DESK_TITLE[desk]}
                  </span>
                  <span className="stencil text-ink-muted">
                    floor: {RANK_TITLE[DESK_RANK_FLOOR[desk]]}
                  </span>
                </div>
                <p className="mt-1 text-sm text-ink-muted">{DESK_BRIEF[desk]}</p>
              </div>
            ))}
          </div>
        </div>
        <p>
          A promotion needs sealed evidence from completed assignments: the assignment ids are
          carried in the promotion event. No rank, including Floor Trader, ever holds a capability
          that can move funds.
        </p>
      </Section>

      <Section id="xp" title="How XP is earned, and why profit never counts">
        <p>
          XP comes from work quality alone: units of work completed, decision coverage against what
          an assignment required, peak drawdown against the mandate ceiling, and turnover against
          the mandate ceiling. Every XP award carries its reason inside the event that granted it.
          There is no function anywhere that sets XP directly.
        </p>
        <p>
          Profit contributes nothing. A TEMP that made money by breaching its mandate is a worse
          employee than one that stood aside all week, and the ladder says so. Career state and
          financial state are separate types folded by separate functions; the career fold does not
          match the financial event at all, so a profit figure cannot reach a rank even by accident.
        </p>
      </Section>

      <Section id="record" title="The append-only record">
        <p>
          Employment events are appended and never updated or deleted. Rank, XP, shift status,
          coverage and mandate usage are not stored anywhere: they are recomputed from the events
          on every read. If a number can be folded from the record, it is folded, so the record and
          the display cannot drift apart.
        </p>
        <p>
          A stand-aside is a logged decision with a price, a model price and a gap, not a gap in the
          log. You can read the whole thing on{" "}
          <Link to="/performance" className="underline">
            the employment record
          </Link>
          .
        </p>
        <p>
          Where a position has no usable price, it is excluded from the valuation and named as
          unpriced. Cost is never substituted for an unknown mark and zero is never shown for
          unknown.
        </p>
      </Section>

      <Section id="desk" title="What the work actually is">
        <p>
          TEMP Agency puts your digital workers to work researching markets, identifying potential
          opportunities, and managing trades within your chosen permissions and risk limits. The
          platform supports Kraken trading, a limited connected-wallet trading route on Robinhood
          Chain, and a separate Polymarket prediction desk. TEMPs can practice with simulated funds
          or trade real funds when properly connected and authorized, with automatic execution
          available on supported routes and wallet approval required for current Polymarket orders.
          Activity and results are recorded so you can review each TEMP&apos;s work, monitor
          performance, and pause or stop trading.
        </p>
      </Section>

      <Section id="no-funds" title="Why the app can never move funds">
        <p>
          There is no API key, no private key and no credential anywhere in this codebase, and no
          withdrawal or transfer path exists to call. An order is an EIP-712 typed-data struct
          authorising one order, at one price, for one size. Your own wallet signs it and you see
          the whole struct before you do. Your TEMP trades in a sandbox.
        </p>
        <p>
          That is also why a promotion changes what a TEMP may propose, never what it may move.
          Start on{" "}
          <Link to="/hire" className="underline">
            the hire page
          </Link>
          .
        </p>
      </Section>
      <Section id="risk" title="Risk: what stops a bad trade">
        <p>
          Trading here is real money, and real money can be lost. These are the brakes, in the
          order every trade meets them:
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <strong>Training first.</strong> A new TEMP trains on paper and cannot trade until it
            is promoted.
          </li>
          <li>
            <strong>The edge floor.</strong> A TEMP only acts when its price and the market&apos;s
            disagree by more than the floor. A losing book raises the floor; it never lowers it.
          </li>
          <li>
            <strong>The Risk Supervisor.</strong> Every order is checked for rank, desk, price
            sanity and a closed or expired market. Refusals are written to the record.
          </li>
          <li>
            <strong>Your caps.</strong> Each strategy rule has a per-trade stake and a daily cap.
            Concentration limits stop too much riding on one coin or one settlement date.
          </li>
          <li>
            <strong>Manual or Automatic.</strong> On Manual every trade waits for you. On Automatic
            the caps above are the only brake, so set them to what you can afford to lose.
          </li>
          <li>
            <strong>The kill switch.</strong> Pause stops new trades; Stop also cancels open orders.
            It is at the top of every page and lands mid-run.
          </li>
        </ul>
      </Section>
    </main>
  );
}
