import { describe, expect, it } from "vitest";
import { PULLBACK_CAP_PARAMS, PULLBACK_PARAMS, REENTRY_PARAMS } from "@/domain/strategy-params";
import { builtinChoices } from "@/domain/start-flow";
import {
  CONNECT_HEADING,
  CONNECT_LINE,
  FLOW_VENUES,
  LIVE_BLOCKED_LINE,
  NOT_ELIGIBLE_LINE,
  PAPER_BUTTON,
  WAITING_LINE,
  connectLabel,
  holderEligible,
  levelDetail,
  liveSummary,
  rowButton,
  rowSummary,
  settingsDraft,
  setupChecklist,
  splitKeySettings,
  startChoice,
  statusChip,
  statusLine,
  type FlowFacts,
} from "@/domain/start-flow";

const ready: FlowFacts = {
  walletConnected: true,
  held: 1,
  analystOrHigher: true,
  liveUnlocked: false,
  venueConnected: false,
  strategyPicked: false,
  started: false,
};

describe("start flow checklist", () => {
  it("starts with a wallet line and one next step", () => {
    const model = setupChecklist({ ...ready, walletConnected: false, held: null, analystOrHigher: false });
    expect(CONNECT_HEADING).toBe("Put your agents to work");
    expect(CONNECT_LINE).toContain("temp Agency");
    expect(model.lines.map((line) => line.done)).toEqual([false, false, false, false]);
    expect(model.nextLabel).toBe("Connect wallet");
    expect(model.complete).toBe(false);
  });

  it("turns each finished line on and names the next step", () => {
    const wallet = setupChecklist(ready);
    expect(levelDetail(ready)).toBe("Wallet connected · 1 Analyst");
    expect(wallet.lines[0]?.done).toBe(true);
    expect(wallet.nextLabel).toBe("Continue: connect a venue");
    expect(wallet.nextScreen).toBe("venue");

    const venue = setupChecklist({ ...ready, venueConnected: true });
    expect(venue.lines.map((line) => line.done)).toEqual([true, true, false, false]);
    expect(venue.nextLabel).toBe("Continue: pick a strategy");

    const strategy = setupChecklist({ ...ready, venueConnected: true, strategyPicked: true });
    expect(strategy.nextLabel).toBe("Continue: start on paper");
    expect(strategy.nextScreen).toBe("settings");

    const done = setupChecklist({ ...ready, venueConnected: true, strategyPicked: true, started: true });
    expect(done.complete).toBe(true);
    expect(done.nextLabel).toBeNull();
  });

  it("stops interns and empty wallets, and greys the later lines", () => {
    const intern = setupChecklist({ ...ready, analystOrHigher: false, held: 2, liveUnlocked: true });
    expect(holderEligible(intern && { ...ready, analystOrHigher: false, held: 2 })).toBe(false);
    expect(intern.notEligible).toBe(true);
    expect(intern.notice).toBe(NOT_ELIGIBLE_LINE);
    expect(intern.nextLabel).toBeNull();
    expect(intern.lines.slice(1).every((line) => line.greyed && !line.done)).toBe(true);

    const empty = setupChecklist({ ...ready, held: 0, analystOrHigher: true });
    expect(empty.notEligible).toBe(true);
    expect(empty.notice).toBe(NOT_ELIGIBLE_LINE);
    expect(empty.lines[1]?.greyed).toBe(true);
  });
});

describe("strategy status", () => {
  it("maps to Off, Paper, Live or Paused and a single button", () => {
    expect(statusChip({ armed: false, paperOnly: false, liveEnabled: true, tradingState: "running" })).toBe("Off");
    expect(statusChip({ armed: true, paperOnly: true, liveEnabled: true, tradingState: "running" })).toBe("Paper");
    expect(statusChip({ armed: true, paperOnly: false, liveEnabled: false, tradingState: "running" })).toBe("Paper");
    expect(statusChip({ armed: true, paperOnly: false, liveEnabled: true, tradingState: "running" })).toBe("Live");
    expect(statusChip({ armed: true, paperOnly: false, liveEnabled: true, tradingState: "paused" })).toBe("Paused");
    expect(statusChip({ armed: true, paperOnly: false, liveEnabled: true, tradingState: "stopped" })).toBe("Paused");
    expect(rowButton("Off")).toBe("Start");
    expect(rowButton("Paper")).toBe("Stop");
    expect(rowButton("Live")).toBe("Stop");
    expect(rowButton("Paused")).toBe("Resume");
  });

  it("says Waiting for a setup instead of a gate line", () => {
    expect(statusLine(false)).toBe(WAITING_LINE);
    expect(statusLine(null)).toBe("Waiting for a setup");
    expect(statusLine(true)).toBe("A setup can pass");
    expect(statusLine(false)).not.toMatch(/Gate|armed/i);
    expect(rowSummary(50, "Kraken", "Crypto Spot")).toBe("$50 · Kraken · Crypto Spot");
  });
});

describe("key settings and start", () => {
  it("keeps stake, stop and take profit in front and counts the rest as Advanced", () => {
    const pullback = splitKeySettings([...PULLBACK_PARAMS, ...PULLBACK_CAP_PARAMS]);
    expect(pullback.front.map((spec) => spec.key)).toEqual(["max_stake_usd"]);
    expect(pullback.advancedLabel).toBe(`Advanced (${pullback.advanced.length} settings, defaults filled in)`);
    expect(pullback.advanced.some((spec) => spec.key === "max_stake_usd")).toBe(false);

    const reentry = splitKeySettings(REENTRY_PARAMS);
    expect(reentry.front.map((spec) => spec.key)).toEqual(["max_stake_usd", "stop_loss_pct", "take_profit_pct"]);
    expect(reentry.advanced.length).toBe(REENTRY_PARAMS.length - 3);
    expect(settingsDraft(reentry.front)["max_stake_usd"]).toBe("6");
    expect(settingsDraft(reentry.front)["stop_loss_pct"]).toBe("3.5");
  });

  it("saves and starts paper in one choice, and live still confirms", () => {
    expect(PAPER_BUTTON).toBe("Start on paper");
    expect(startChoice("paper", false)).toEqual({ kind: "paper", steps: ["save", "paper"], confirm: false });
    const paperOn = startChoice("paper", true);
    expect(paperOn.kind === "paper" && paperOn.confirm).toBe(false);
    expect(startChoice("live", false)).toEqual({ kind: "blocked", reason: LIVE_BLOCKED_LINE });
    expect(startChoice("live", true)).toEqual({ kind: "live", confirm: true });
    expect(liveSummary("Kraken", "crypto_spot", 50)).toBe("Kraken · Crypto Spot · up to $50 a trade");
  });

  it("lists the six built-in strategies and greys what the venue cannot use", () => {
    const kraken = builtinChoices("kraken", true);
    expect(kraken.map((item) => item.name)).toEqual([
      "Re-entry",
      "Perfect Pullback",
      "Short",
      "The Hedge Point",
      "The Hedge Point · Order Flow Only",
      "Kalshi Event Edge",
    ]);
    expect(kraken.find((item) => item.id === "short")?.tag).toBe("PAPER ONLY");
    expect(kraken.find((item) => item.id === "short")?.paperOnly).toBe(true);
    expect(kraken.find((item) => item.id === "kalshi_edge")?.unavailable).toBe(true);
    expect(kraken.find((item) => item.id === "kalshi_edge")?.summary).toBe("");
    expect(builtinChoices("robinhood", true).filter((item) => !item.unavailable).map((item) => item.id)).toEqual(["reentry"]);
    expect(builtinChoices("kraken", false).every((item) => item.unavailable)).toBe(true);
  });

  it("lists Kalshi and the MCP paths as locked", () => {
    expect(FLOW_VENUES.filter((venue) => !venue.selectable).map((venue) => venue.id)).toEqual([
      "kraken_mcp",
      "robinhood_mcp",
      "kalshi",
    ]);
    expect(connectLabel("kraken")).toBe("Connect Kraken");
    expect(connectLabel("kalshi")).toBe("Coming later");
    expect(FLOW_VENUES.find((venue) => venue.id === "kalshi")?.detail).toBe("coming later");
  });
});
