import { createFileRoute, Link } from "@tanstack/react-router";
import { DESK_BRIEF, DESK_RANK_FLOOR } from "@/domain/desks";
import { DESK_TITLE, RANK_ORDER, RANK_TITLE, type Desk } from "@/domain/events";
import { liveTradingStatusCopy } from "@/domain/live-status-copy";
import { SectionTabs } from "@/components/SectionTabs";

export const Route = createFileRoute("/how-it-works")({
  head: () => ({
    meta: [
      { title: "How it works: TEMP Agency" },
      {
        name: "description",
        content:
          "Use your Temp Agent to climb the employment ladder and up the leaderboard or trade live on your behalf. What is a TEMP? The six ranks and five desks, how XP is earned, the append-only record, what the work is, and why the app can never withdraw funds.",
      },
      { property: "og:title", content: "How it works: TEMP Agency" },
      {
        property: "og:description",
        content:
          "Use your Temp Agent to climb the employment ladder and up the leaderboard or trade live on your behalf.",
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
        Use your Temp Agent to climb the employment ladder and up the leaderboard or trade live on your behalf.
      </p>

      <nav aria-label="On this page" className="mt-5 max-w-3xl border-2 border-line bg-paper p-3">
        <ul className="grid grid-cols-1 gap-1 font-mono text-xs sm:grid-cols-2">
          {[
            ["autonomous-trading", "Paths to live autonomous trading"],
            ["what-a-temp-is", "What is a TEMP?"],
            ["the-ladder", "The ladder and the desks"],
            ["xp", "Account points and work-quality ranks"],
            ["record", "The append-only record"],
            ["desk", "Holder eligibility"],
            ["no-funds", "Why the app cannot withdraw funds"],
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

      <Section id="autonomous-trading" title="Paths to live autonomous trading">
        <p>Follow six instructional cards: hire an eligible TEMP, register and activate its agent, commission it, set strategy and risk limits, complete live activation, then confirm Running and Automatic.</p>
        <p>An agent has zero trading authority unless commissioned by the owner in Trading Configuration. Registration, activation and reading the tutorial do not grant it. Every live entry still passes the Risk Supervisor and execution checks; a qualifying setup is required.</p>
        <Link to="/tutorial/live" className="inline-flex min-h-11 items-center border-2 border-line bg-lime px-3 font-mono text-xs text-ink">Start live trading walkthrough</Link>
      </Section>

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
          carried in the promotion event. It also needs the competency minimums for the current
          rank. Those scores are folded from the record. There is no self-assessment. Decision
          coverage, mandate drawdown and turnover, and the competency gates are separate
          measures. No rank, including Floor Trader, ever holds a capability that can move funds.
        </p>
        <p>
          Career-game paper orders start at Junior Trader. Interns and Analysts research and do
          not paper-execute those jobs. Account paper and live eligibility are a separate check.
          Only a Floor Trader is a qualified Floor Trader. Reaching the desk as a Senior Trader
          does not award that rank.
        </p>
      </Section>

      <Section id="xp" title="Account points and work-quality ranks">
        <p>Agents earn rank from training, paper-desk decisions and finished jobs, never profit. Agents earn no trade XP. Interns research and train only.</p>
        <p>A close with at least $5 net after fees earns 100 account points, up to 20 scoring closes per New York day independently on paper and live. First promotions from Analyst through Floor Trader pay 50 account points each, up to 250 per account and agent.</p>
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

      <Section id="desk" title="Holder eligibility">
        <p>A holder owns at least one TEMP across all linked wallets. Failed ownership reads retain the last-known count. Nonholders may browse, read tutorials and view boards, but cannot hire, train, save strategies, trade or earn points.</p>
        <p>Paper needs a currently held Analyst-or-higher agent, not a live unlock. Live needs a recorded Floor Trader unlock or Analyst-or-higher override, a currently held Analyst-or-higher agent and approval. An override pauses that agent's climb. {liveTradingStatusCopy("Live remains inactive in this preview.")}</p>
        <p>Each paper and live open-slot pool equals the number of NFTs held, tightened by strategy limits. Selling some NFTs never closes positions early. Selling all ends paper funds, clears points and live unlock, and queues positions flat without scores. Rebuy starts fresh $10,000 paper with Intern rank; history and titles stay.</p>
      </Section>
      <Section id="no-funds" title="Trading authority">
        <p>Choose your strategy on the account Strategy page. Kraken, Robinhood and wallet routes reuse the same location, leverage, approval, revocation and kill-switch checks. No withdrawal path is provided.</p>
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
            every eligibility and safety gate still applies.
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
