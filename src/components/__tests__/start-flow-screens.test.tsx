// @vitest-environment happy-dom
import { createRoot } from "react-dom/client";
import { act } from "react";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { StrategyParamsEditor } from "@/components/StrategyParamsEditor";
import { PULLBACK_CAP_PARAMS, PULLBACK_PARAMS, REENTRY_PARAMS } from "@/domain/strategy-params";
import {
  ConnectVenueCard,
  ConnectWalletScreen,
  GoLiveConfirm,
  KeySettingsScreen,
  PickStrategyScreen,
  SetupChecklist,
  StatusPill,
  StrategyHome,
  StrategyRow,
  TradeModeSwitch,
} from "@/components/start-flow/flow-ui";
import { settingsDraft, setupChecklist, splitKeySettings, type FlowFacts } from "@/domain/start-flow";
import { tradingTypeChoices } from "@/domain/trading-types";

const analyst: FlowFacts = {
  walletConnected: true,
  held: 1,
  analystOrHigher: true,
  liveUnlocked: false,
  venueConnected: true,
  strategyPicked: true,
  started: false,
};

describe("start flow screens", () => {
  it("shows only the connect heading, one line and the button", () => {
    const html = renderToStaticMarkup(<ConnectWalletScreen onConnect={() => undefined} />);
    expect(html).toContain("Put your agents to work");
    expect(html).toContain("Connect the wallet that holds your temp Agency NFTs.");
    expect(html).toContain("Connect wallet");
    expect(html.match(/<button/g)?.length).toBe(1);
  });

  it("greys later checklist lines when the holder is not eligible", () => {
    const model = setupChecklist({ ...analyst, analystOrHigher: false, held: 3 });
    const html = renderToStaticMarkup(<SetupChecklist model={model} />);
    expect(html).toContain("You need an Analyst or higher to trade");
    expect(html).toContain('href="/hire"');
    expect(html).toContain("Your agents");
    const grey = html.match(/aria-disabled="true"/g) ?? [];
    expect(grey.length).toBe(3);
    expect(html).not.toContain("Continue:");
  });

  it("keeps advanced settings collapsed and starts paper in one click", async () => {
    const specs = [...PULLBACK_PARAMS, ...PULLBACK_CAP_PARAMS];
    const split = splitKeySettings(specs);
    const onStartPaper = vi.fn();
    const onGoLive = vi.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        <KeySettingsScreen
          strategy={{ id: "pullback", name: "Perfect Pullback", summary: "Buys a 9 EMA pullback in an uptrend.", rules: "rules" }}
          split={split}
          draft={settingsDraft(specs)}
          onDraft={() => undefined}
          stake={50}
          venueLabel="Kraken"
          tradingType="crypto_spot"
          liveUnlocked={false}
          onStartPaper={onStartPaper}
          onGoLive={onGoLive}
        />,
      );
    });
    expect(host.textContent).toContain(split.advancedLabel);
    expect(host.textContent).toContain("Per Trade Amount in USD");
    expect(host.textContent).toContain("Under wick");
    expect(host.textContent).toContain("Next resistance");
    expect(host.querySelector("details")?.hasAttribute("open")).toBe(false);
    expect(host.textContent).not.toContain("Entry signal");
    expect(host.textContent).not.toContain("Review & save");
    const paper = [...host.querySelectorAll("button")].find((button) => button.textContent === "Start on paper");
    await act(async () => {
      paper?.click();
    });
    expect(onStartPaper).toHaveBeenCalledTimes(1);
    expect(onGoLive).not.toHaveBeenCalled();
    expect(host.querySelector("[role='dialog']")).toBeNull();
    root.unmount();
    host.remove();
  });

  it("asks before go live and refuses it without a Floor Trader unlock", async () => {
    const split = splitKeySettings(REENTRY_PARAMS);
    const onGoLive = vi.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        <KeySettingsScreen
          strategy={{ id: "reentry", name: "Re-entry", summary: "Buys back after a dip and recovery.", rules: "rules" }}
          split={split}
          draft={settingsDraft(REENTRY_PARAMS)}
          onDraft={() => undefined}
          stake={50}
          venueLabel="Kraken"
          tradingType="crypto_spot"
          liveUnlocked={false}
          onStartPaper={() => undefined}
          onGoLive={onGoLive}
        />,
      );
    });
    const blocked = [...host.querySelectorAll("button")].find((button) => button.textContent === "Go live instead");
    expect(blocked?.disabled).toBe(true);
    expect(host.textContent).toContain("Floor Trader");
    await act(async () => {
      blocked?.click();
    });
    expect(onGoLive).not.toHaveBeenCalled();

    await act(async () => {
      root.render(
        <KeySettingsScreen
          strategy={{ id: "reentry", name: "Re-entry", summary: "Buys back after a dip and recovery.", rules: "rules" }}
          split={split}
          draft={settingsDraft(REENTRY_PARAMS)}
          onDraft={() => undefined}
          stake={50}
          venueLabel="Kraken"
          tradingType="crypto_spot"
          liveUnlocked
          onStartPaper={() => undefined}
          onGoLive={onGoLive}
        />,
      );
    });
    const ask = [...host.querySelectorAll("button")].find((button) => button.textContent === "Go live instead");
    await act(async () => {
      ask?.click();
    });
    expect(host.textContent).toContain("Trade with real money?");
    expect(host.textContent).toContain("Kraken · Crypto Spot · up to $50 a trade");
    const dialog = host.querySelector("[role='dialog']");
    const confirm = [...(dialog?.querySelectorAll("button") ?? [])].find((button) => button.textContent === "Go live");
    expect(confirm?.disabled).toBe(true);
    const box = dialog?.querySelector("input[type='checkbox']") as HTMLInputElement;
    await act(async () => {
      box.click();
    });
    const go = [...(host.querySelector("[role='dialog']")?.querySelectorAll("button") ?? [])].find((button) => button.textContent === "Go live");
    await act(async () => {
      go?.click();
    });
    expect(onGoLive).toHaveBeenCalledTimes(1);
    root.unmount();
    host.remove();
  });

  it("puts Manual and Automatic on the profile switch and Pause all in the status pill", () => {
    const mode = renderToStaticMarkup(
      <TradeModeSwitch automatic={false} notices={false} onManual={() => undefined} onAutomatic={() => undefined} onNotices={() => undefined} />,
    );
    expect(mode).toContain("Manual");
    expect(mode).toContain("Automatic");
    expect(mode).toContain("Trading mode");
    const pill = renderToStaticMarkup(
      <StatusPill label="Running" onPauseAll={() => undefined} onStopAll={() => undefined} onResume={() => undefined} />,
    );
    expect(pill).toContain("Running");
    expect(pill).toContain("Pause all");
    expect(pill).toContain("Stop all");
    expect(pill).not.toContain("Manual");
  });

  it("keeps price history off the strategy page and the trading mode off the header control", () => {
    const page = readFileSync(resolve("src/components/StrategySourcePage.tsx"), "utf8");
    const header = readFileSync(resolve("src/components/TradingControl.tsx"), "utf8");
    const profile = readFileSync(resolve("src/routes/_authenticated/profile.tsx"), "utf8");
    expect(page).not.toContain("PriceHistory");
    expect(page).not.toContain("Gate: none pass");
    expect(header).not.toContain('aria-label="Trade mode"');
    expect(profile).toContain("ProfileTradingMode");
    const choices = tradingTypeChoices({
      venue: "kraken",
      keys: { kraken: true, robinhood: false, kalshi: false },
      level: { held: 1, analystOrHigher: true, liveUnlocked: false },
    });
    expect(choices.filter((choice) => !choice.disabled).map((choice) => choice.id)).toEqual(["crypto_spot"]);
  });

  it("locks the strategy list until Change and keeps Continue off until a type is picked", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    let strategy = "";
    let type = "";
    const draw = () => {
      root.render(
        <PickStrategyScreen
          venue="kraken"
          eligible
          strategyId={strategy}
          onStrategy={(id) => {
            strategy = id;
            draw();
          }}
          onClearStrategy={() => {
            strategy = "";
            draw();
          }}
          tradingType={type as ""}
          onType={(id) => {
            type = id;
            draw();
          }}
          onClearType={() => {
            type = "";
            draw();
          }}
          typeChoices={tradingTypeChoices({
            venue: "kraken",
            keys: { kraken: true, robinhood: false, kalshi: false },
            level: { held: 1, analystOrHigher: true, liveUnlocked: true },
          })}
          saved={[{ id: "saved:1", name: "My custom", summary: "Saved setup", how: "", paperOnly: false, unavailable: false, tag: "" }]}
          onContinue={() => undefined}
        />,
      );
    };
    await act(async () => {
      draw();
    });
    const openStrategy = [...host.querySelectorAll("button")].find((button) => button.textContent?.includes("Choose a strategy"));
    await act(async () => {
      openStrategy?.click();
    });
    expect(host.textContent).toContain("Kalshi Event Edge");
    expect(host.textContent).toContain("PAPER ONLY");
    expect(host.textContent).toContain("My Setups");
    expect(host.textContent).toContain("My custom");
    const kalshi = [...host.querySelectorAll("button")].find((button) => button.textContent?.includes("Kalshi Event Edge"));
    expect(kalshi?.disabled).toBe(true);
    const pullback = [...host.querySelectorAll("button")].find((button) => button.textContent?.startsWith("Perfect Pullback"));
    await act(async () => {
      pullback?.click();
      strategy = "pullback";
      draw();
    });
    const short = [...host.querySelectorAll("button")].find((button) => button.textContent?.includes("Short"));
    expect(short?.disabled).toBe(true);
    const change = [...host.querySelectorAll("button")].find((button) => button.textContent === "Change");
    expect(change).toBeTruthy();
    const cont = [...host.querySelectorAll("button")].find((button) => button.textContent === "Continue");
    expect(cont?.disabled).toBe(true);
    await act(async () => {
      change?.click();
    });
    root.unmount();
    host.remove();
  });

  it("puts the dollar sign inside the amount field and not after the label", () => {
    const html = renderToStaticMarkup(
      <StrategyParamsEditor
        title="Settings"
        specs={REENTRY_PARAMS.filter((spec) => spec.key === "max_stake_usd")}
        values={{ max_stake_usd: 50 }}
        onSave={async () => ({ ok: true })}
        requireChange={false}
        startOpen
      />,
    );
    expect(html).toContain("Per Trade Amount in USD");
    expect(html).not.toContain("Per Trade Amount in USD, $");
    expect(html).toContain(">$</span>");
  });

  it("writes a mobile preview of the new screens", () => {
    const base = {
      walletConnected: true,
      held: 1,
      analystOrHigher: true,
      liveUnlocked: true,
      venueConnected: false,
      strategyPicked: false,
      started: false,
    };
    const checklist = setupChecklist(base);
    const intern = setupChecklist({ ...base, held: 2, analystOrHigher: false, liveUnlocked: false });
    const pullbackSpecs = [...PULLBACK_PARAMS, ...PULLBACK_CAP_PARAMS];
    const typeChoices = tradingTypeChoices({
      venue: "kraken",
      keys: { kraken: true, robinhood: false, kalshi: false },
      level: { held: 1, analystOrHigher: true, liveUnlocked: true },
    });
    const parts = [
      ["1. Connect wallet", renderToStaticMarkup(<ConnectWalletScreen onConnect={() => undefined} />)],
      ["2. Setup checklist", renderToStaticMarkup(<SetupChecklist model={checklist} showContinue onContinue={() => undefined} />)],
      ["2b. Not eligible", renderToStaticMarkup(<SetupChecklist model={intern} />)],
      ["3. Connect venue", renderToStaticMarkup(<ConnectVenueCard selected="kraken" onSelect={() => undefined} apiKey="" secret="" onApiKey={() => undefined} onSecret={() => undefined} onPaste={() => undefined} onConnect={() => undefined} />)],
      ["4a. Nothing picked", renderToStaticMarkup(<PickStrategyScreen venue="kraken" eligible strategyId="" onStrategy={() => undefined} onClearStrategy={() => undefined} tradingType="" onType={() => undefined} onClearType={() => undefined} typeChoices={typeChoices} saved={[]} onContinue={() => undefined} />)],
      ["4b. Strategy list", renderToStaticMarkup(<PickStrategyScreen venue="kraken" eligible strategyId="pullback" onStrategy={() => undefined} onClearStrategy={() => undefined} tradingType="" onType={() => undefined} onClearType={() => undefined} typeChoices={typeChoices} saved={[{ id: "saved:1", name: "Saved setup", summary: "Holder setup", how: "Saved on this account.", paperOnly: false, unavailable: false, tag: "" }]} onContinue={() => undefined} forceStrategiesOpen />)],
      ["4c. Trading type", renderToStaticMarkup(<PickStrategyScreen venue="kraken" eligible strategyId="pullback" onStrategy={() => undefined} onClearStrategy={() => undefined} tradingType="crypto_spot" onType={() => undefined} onClearType={() => undefined} typeChoices={typeChoices} saved={[]} onContinue={() => undefined} forceTypesOpen />)],
      ["4d. Ready", renderToStaticMarkup(<PickStrategyScreen venue="kraken" eligible strategyId="pullback" onStrategy={() => undefined} onClearStrategy={() => undefined} tradingType="crypto_spot" onType={() => undefined} onClearType={() => undefined} typeChoices={typeChoices} saved={[]} onContinue={() => undefined} />)],
      ["Dollar field", renderToStaticMarkup(<StrategyParamsEditor title="Settings" specs={REENTRY_PARAMS.filter((spec) => spec.key === "max_stake_usd")} values={{ max_stake_usd: 50 }} onSave={async () => ({ ok: true })} requireChange={false} startOpen />)],
      ["Venue lock", renderToStaticMarkup(<ConnectVenueCard selected="kraken" onSelect={() => undefined} apiKey="" secret="" onApiKey={() => undefined} onSecret={() => undefined} onPaste={() => undefined} onConnect={() => undefined} />)],
      ["5. Key settings", renderToStaticMarkup(<KeySettingsScreen strategy={{ id: "pullback", name: "Perfect Pullback", summary: "Buys a 9 EMA pullback in an uptrend.", rules: "rules" }} split={splitKeySettings(pullbackSpecs)} draft={settingsDraft(pullbackSpecs)} onDraft={() => undefined} stake={50} venueLabel="Kraken" tradingType="crypto_spot" liveUnlocked onStartPaper={() => undefined} onGoLive={() => undefined} />)],
      ["6. Go live", renderToStaticMarkup(<GoLiveConfirm summary="Kraken · Crypto Spot · up to $50 a trade" agreed={false} onAgree={() => undefined} onCancel={() => undefined} onConfirm={() => undefined} />)],
      ["7. Your strategies", renderToStaticMarkup(<StrategyHome onNew={() => undefined}><StrategyRow name="Perfect Pullback" chip="Live" summary="$50 · Kraken · Crypto Spot" line="Waiting for a setup" onMain={() => undefined} onEdit={() => undefined} onCopy={() => undefined} onTurnOff={() => undefined} /><StrategyRow name="Re-entry" chip="Paper" summary="$25 · Kraken · Crypto Spot" line="Waiting for a setup" onMain={() => undefined} onEdit={() => undefined} onCopy={() => undefined} onTurnOff={() => undefined} /></StrategyHome>)],
    ] as const;
    const css = "body{margin:0;background:#0c0c0e;color:#f4f4f5;font-family:ui-sans-serif,system-ui,sans-serif}.relative{position:relative}.absolute{position:absolute}.left-2{left:.5rem}.left-3{left:.75rem}.top-1\\/2{top:50%}.pl-6{padding-left:1.5rem}.pl-7{padding-left:1.75rem}.-translate-y-1\\/2{transform:translateY(-50%)}.grid{display:flex;flex-direction:column;gap:18px;padding:16px;align-items:center}.phone{width:390px;background:#111113;border:1px solid #2a2a2e;border-radius:28px;padding:18px 14px 22px;box-sizing:border-box}h1.shot{color:#a1a1aa;font-size:12px;letter-spacing:.08em;text-transform:uppercase;margin:0 0 8px}.bg-sunk{background:#18181b}.bg-paper{background:#09090b;color:#f4f4f5}.text-ink-muted{color:#a1a1aa}.text-emerald-400{color:#34d399}button{color:inherit;appearance:none}button[class*='bg-[#f5c518']{background:#f5c518;color:#111;border:0;border-radius:10px;font-weight:650;min-height:44px;width:100%}button[class*='appearance-none']{background:transparent;border:0;width:auto;min-height:44px;color:inherit}.text-\\[\\#f5c518\\]{color:#f5c518}.block{display:block}.flex{display:flex}.flex-col{flex-direction:column}button[class*='bg-'][class*='f5c518']{background:#f5c518;color:#111;width:100%;border:0;border-radius:10px;min-height:44px;font-weight:700}.items-center{align-items:center}.justify-between{justify-content:space-between}.w-full{width:100%}.min-h-11{min-height:44px}.text-sm{font-size:14px}.text-base{font-size:16px}.text-xs{font-size:12px}.font-semibold{font-weight:650}.uppercase{text-transform:uppercase}.max-w-md{max-width:28rem}.mx-auto{margin-left:auto;margin-right:auto}.overflow-y-auto{overflow-y:auto}.border-l-4{border-left:4px solid #f5c518}input,select{background:#09090b;color:#f4f4f5;border:1px solid #3f3f46;border-radius:10px;min-height:2.75rem;width:100%;box-sizing:border-box}[class*='venue-selected-kraken'],[class*='venue-chip-kraken']{background:#6d28d9;color:#fff}[aria-disabled='true'],button:disabled{opacity:.45}ol{list-style:none;padding:0;margin:0}.rounded-2xl{border:1px solid #3f3f46;border-radius:16px;padding:1rem}.text-2xl{font-size:1.45rem}.text-lg{font-size:1.1rem}.font-semibold{font-weight:650}.mt-2{margin-top:.5rem}.mt-4{margin-top:1rem}.mt-5{margin-top:1.25rem}.mt-6{margin-top:1.5rem}article{border:1px solid #3f3f46;border-radius:16px;padding:.75rem;margin-top:.5rem}";
    const body = parts
      .map(([title, html], index) => `<section class="phone" id="screen-${index}"><h1 class="shot">${title}</h1>${html}</section>`)
      .join("");
    mkdirSync("/tmp/start-flow-preview", { recursive: true });
    writeFileSync("/tmp/start-flow-preview/index.html", `<!doctype html><meta charset="utf-8"><title>Start flow</title><style>${css}</style><div class="grid">${body}</div>`);
    expect(parts.length).toBe(13);
  });
});
