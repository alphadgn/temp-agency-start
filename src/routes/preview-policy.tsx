import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { NotificationButton } from "@/components/FloatingNotifications";
import { MARKET_CONDITIONS_COPY } from "@/components/MarketConditionsPanel";
import { TradingTypeFilterBar } from "@/components/TradingTypeFilter";
import { ThinkTankPanel } from "@/components/ThinkTankPanel";
import { CredentialPostureList } from "@/components/CredentialPostureList";
import { PerpsLocationNotice } from "@/components/PerpsLocationNotice";
import { credentialPosture } from "@/domain/credential-posture";
import { perpsAccess } from "@/domain/perps-geo";
import { useTradingTypeFilter } from "@/components/useTradingType";

/** Mock gallery for the policy screens. No account, no keys, no orders. */
export const Route = createFileRoute("/preview-policy")({
  head: () => ({
    meta: [
      { title: "Policy preview: TEMP Agency" },
      {
        name: "description",
        content:
          "Mock screens for market wording, notification badges, trading type, The Think Tank and key status. No account and no orders.",
      },
    ],
  }),
  component: PreviewPolicy,
});

const storedOff = credentialPosture({
  venue: "robinhood",
  entered: true,
  verifiedAtSave: true,
  liveEnabled: false,
  tradePermissionConfirmed: false,
  operatorTransport: null,
});

const kalshiLiveAccount = credentialPosture({
  venue: "kalshi",
  entered: true,
  verifiedAtSave: true,
  liveEnabled: true,
  tradePermissionConfirmed: false,
  operatorTransport: null,
});

const mcpOnly = credentialPosture({
  venue: "robinhood",
  entered: false,
  verifiedAtSave: false,
  liveEnabled: false,
  tradePermissionConfirmed: false,
  operatorTransport: "mcp",
});

function PreviewPolicy() {
  const [filter, setFilter] = useTradingTypeFilter();
  const [residence, setResidence] = useState<string | null>("US");
  const blocked = perpsAccess({ requestCountry: null, declaredResidence: residence });
  return (
    <main className="mx-auto max-w-3xl px-4 py-6">
      <h1 className="text-2xl">Policy preview</h1>
      <p className="mt-2 text-sm">
        Mock data only. This page does not read a key, call an exchange, or place an order. The same
        controls are on the strategy pages and on Daily risk review.
      </p>

      <section className="mt-6" aria-label="Market wording">
        <h2 className="text-xl">Current Market Conditions, NFA</h2>
        <p className="mt-2 text-sm">{MARKET_CONDITIONS_COPY}</p>
        <article className="panel mt-3 p-3">
          <div className="flex items-baseline justify-between">
            <h3 className="text-lg">BTC</h3>
            <span className="font-mono text-xs">$75,992</span>
          </div>
          <p className="stencil mt-1 text-sm font-bold">LEAN SHORT · medium confidence</p>
          <p className="mt-1 text-xs">Price below a falling EMA20/EMA50, RSI 40.5 not oversold.</p>
          <dl className="mt-2 grid grid-cols-2 gap-x-2 font-mono text-[11px]">
            <dt className="text-ink-muted">Entry idea</dt>
            <dd>Bounce toward the 20-period EMA near 76832.17 failing</dd>
            <dt className="text-ink-muted">Invalidation</dt>
            <dd>76963.3</dd>
          </dl>
        </article>
      </section>

      <section className="mt-8" aria-label="Notification button">
        <h2 className="text-xl">Notifications</h2>
        <p className="mt-1 text-sm">
          The face is light tan. Counts sit on the rim. The market mark stays orange.
        </p>
        <div className="mt-3 flex flex-wrap gap-8 rounded-none border-2 border-line bg-[#1c1c1c] p-8">
          <NotificationButton
            badges={[
              { severity: "critical", count: 1 },
              { severity: "live_low", count: 2 },
            ]}
            marketAlert
            label="Notifications: 1 critical, 1 market update, 2 live unread"
          />
          <NotificationButton
            badges={[{ severity: "market", count: 1 }]}
            marketAlert
            label="Notifications: 1 market update unread"
          />
        </div>
      </section>

      <TradingTypeFilterBar filter={filter} onChange={setFilter} />

      <section className="mt-6" aria-label="Key status">
        <h2 className="text-xl">Key status</h2>
        <div className="panel mt-3 p-3">
          <h3 className="text-base">Robinhood, key stored, live off</h3>
          <CredentialPostureList posture={storedOff} />
        </div>
        <div className="panel mt-3 p-3">
          <h3 className="text-base">Kalshi, key stored, account live on, orders not enabled</h3>
          <CredentialPostureList posture={kalshiLiveAccount} />
        </div>
        <div className="panel mt-3 p-3">
          <h3 className="text-base">Operator MCP, no key stored</h3>
          <CredentialPostureList posture={mcpOnly} />
        </div>
      </section>

      <section className="mt-6" aria-label="US perps">
        <h2 className="text-xl">Perps location</h2>
        <PerpsLocationNotice
          access={perpsAccess({ requestCountry: null, declaredResidence: null })}
          declared={null}
          onResidence={() => {}}
        />
        <PerpsLocationNotice access={blocked} declared={residence} onResidence={setResidence} />
      </section>

      <ThinkTankPanel consent="none" killSwitch={false} locationBlocked={blocked.blocked} />
    </main>
  );
}
