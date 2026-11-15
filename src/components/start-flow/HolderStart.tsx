import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState, type ReactNode } from "react";

import {
  ConnectVenueCard,
  ConnectWalletScreen,
  KeySettingsScreen,
  PickStrategyScreen,
  SetupChecklist,
  StrategyHome,
  StrategyRow,
  UnavailableTypePrompt,
} from "@/components/start-flow/flow-ui";
import { requestWalletDialog } from "@/lib/wallet-slots";
import { useAuth } from "@/lib/auth";
import { walletOfUser } from "@/domain/wallet-auth";
import { holderStrategySchema } from "@/domain/holder-strategy";
import { PULLBACK_DEFAULTS } from "@/domain/pullback";
import { defaultLimits, presetCsv, presetRules, type PresetId } from "@/domain/presets";
import { SHORT_DEFAULTS } from "@/domain/short";
import { setRuleNumbers } from "@/domain/stake";
import {
  PULLBACK_CAP_PARAMS,
  PULLBACK_PARAMS,
  REENTRY_PARAMS,
  pullbackPatch,
  pullbackValues,
  reentryValues,
  type ParamSpec,
} from "@/domain/strategy-params";
import {
  WAITING_LINE,
  choiceById,
  flowStrategy,
  holderEligible,
  isPaperOnlyChoice,
  rowSummary,
  settingsDraft,
  setupChecklist,
  splitKeySettings,
  startChoice,
  statusChip,
  statusLine,
  type DraftValue,
  type FlowFacts,
  type FlowScreen,
  type FlowVenueId,
  type HouseStrategyId,
} from "@/domain/start-flow";
import {
  selectTradingType,
  tradingFactsFrom,
  tradingTypeChoices,
  type TradingTypeId,
} from "@/domain/trading-types";
import { getSweepPanel } from "@/lib/back2future.functions";
import { goLive, goPaper, stopLive } from "@/lib/go-live.functions";
import { readHolderStrategySetupView, readStrategyArmEligibility, saveHolderStrategySetup } from "@/lib/holder-strategy.functions";
import { connectKrakenApiKey } from "@/lib/kraken.functions";
import { savePullbackStrategy, saveShortStrategy, saveStrategy, setPullbackSettings, setStrategyParams, type StoredStrategy } from "@/lib/strategy.functions";
import { saveHedgeStrategy } from "@/lib/hedge-point.functions";
import { STRATEGIES_KEY } from "@/lib/strategies";
import { getTradingControl, setTradingState } from "@/lib/trading.functions";
import { connectRobinhood, liveTradingStatus } from "@/lib/venues.functions";
import type { StrategyMode } from "@/domain/strategy";

const PULLBACK_SPECS = [...PULLBACK_PARAMS, ...PULLBACK_CAP_PARAMS];

function asRecord(specs: readonly ParamSpec[], draft: Record<string, DraftValue>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const spec of specs) {
    const value = draft[spec.key];
    if (spec.kind === "number") out[spec.key] = typeof value === "string" && value.trim() === "" ? null : Number(value);
    else out[spec.key] = value;
  }
  return out;
}

function stakeOf(draft: Record<string, DraftValue>): number | null {
  const n = Number(draft["max_stake_usd"]);
  return Number.isFinite(n) ? n : null;
}

/**
 * The strategy page flow: checklist, one venue card, one strategy pick,
 * one settings screen, then the compact list. Paper saves and starts together.
 * Go live still goes through the confirm dialog and the existing go-live checks.
 */
export function HolderStart({
  strategies,
  onDisarm,
  spotVenue,
  renderRules,
}: {
  strategies: readonly StoredStrategy[];
  onDisarm: (id: string, mode: StrategyMode) => void;
  spotVenue: "kraken" | "robinhood";
  renderRules: (strategy: StoredStrategy) => ReactNode;
}) {
  const { user } = useAuth();
  const wallet = walletOfUser(user);
  const qc = useQueryClient();
  const readEligibility = useServerFn(readStrategyArmEligibility);
  const readSetups = useServerFn(readHolderStrategySetupView);
  const readLive = useServerFn(liveTradingStatus);
  const readTrading = useServerFn(getTradingControl);
  const connectKraken = useServerFn(connectKrakenApiKey);
  const connectRh = useServerFn(connectRobinhood);
  const savePullback = useServerFn(savePullbackStrategy);
  const saveShort = useServerFn(saveShortStrategy);
  const saveHedge = useServerFn(saveHedgeStrategy);
  const saveReentry = useServerFn(saveStrategy);
  const updatePullback = useServerFn(setPullbackSettings);
  const updateReentry = useServerFn(setStrategyParams);
  const paper = useServerFn(goPaper);
  const live = useServerFn(goLive);
  const stop = useServerFn(stopLive);
  const saveSetup = useServerFn(saveHolderStrategySetup);
  const writeState = useServerFn(setTradingState);
  const fresh = { staleTime: 0, refetchOnMount: "always" as const };
  const eligibility = useQuery({ queryKey: ["strategy-arm-eligibility"], queryFn: () => readEligibility(), ...fresh });
  const setups = useQuery({ queryKey: ["holder-strategy-setup-view"], queryFn: () => readSetups(), ...fresh });
  const liveQ = useQuery({ queryKey: ["live-enabled"], queryFn: () => readLive() });
  const trading = useQuery({ queryKey: ["trading-control"], queryFn: () => readTrading({ data: undefined }) });

  const known = tradingFactsFrom(eligibility.data);
  const [screen, setScreen] = useState<FlowScreen | null>(null);
  const [venue, setVenue] = useState<FlowVenueId | "">(spotVenue);
  const [venueChosen, setVenueChosen] = useState(false);
  const [strategyId, setStrategyId] = useState("");
  const [strategyChosen, setStrategyChosen] = useState(false);
  const [tradingType, setTradingType] = useState<TradingTypeId | "">("");
  const [apiKey, setApiKey] = useState("");
  const [secret, setSecret] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<StoredStrategy | null>(null);
  const [copying, setCopying] = useState(false);
  const [typeSetup, setTypeSetup] = useState<string | null>(null);
  const [pickedType, setPickedType] = useState<TradingTypeId | "">("");

  const specs = strategyId === "pullback" ? PULLBACK_SPECS : REENTRY_PARAMS;
  const split = splitKeySettings(specs);
  const [draft, setDraft] = useState<Record<string, DraftValue>>(() => settingsDraft(PULLBACK_SPECS, pullbackValues(PULLBACK_DEFAULTS, undefined)));

  const flowFacts: FlowFacts = {
    walletConnected: Boolean(wallet),
    held: known.level.held,
    analystOrHigher: known.level.analystOrHigher,
    liveUnlocked: known.level.liveUnlocked,
    venueConnected: known.keys.kraken || known.keys.robinhood || venueChosen,
    strategyPicked: strategies.length > 0 || strategyChosen,
    started: strategies.some((item) => item.armed),
  };
  const model = setupChecklist(flowFacts);
  const current: FlowScreen = !wallet ? "wallet" : (screen ?? (model.complete ? "home" : "checklist"));
  const typeVenue = venue === "robinhood" || venue === "wallet" || venue === "kraken" ? venue : "kraken";
  const choices = tradingTypeChoices({
    venue: typeVenue,
    keys: known.keys,
    level: known.level,
  });
  const paperVenue = venue === "robinhood" ? "robinhood" : "kraken";

  function loadDraft(kind: HouseStrategyId, strategy?: StoredStrategy | null) {
    if (kind === "pullback") {
      setDraft(settingsDraft(PULLBACK_SPECS, pullbackValues(strategy?.pullback ?? PULLBACK_DEFAULTS, strategy?.rules[0])));
      return;
    }
    const rule = strategy?.rules[0];
    setDraft(settingsDraft(REENTRY_PARAMS, rule ? reentryValues(rule) : undefined));
  }

  async function refresh() {
    await Promise.all([
      qc.invalidateQueries({ queryKey: [...STRATEGIES_KEY] }),
      qc.invalidateQueries({ queryKey: ["strategy-arm-eligibility"] }),
      qc.invalidateQueries({ queryKey: ["holder-strategy-setup-view"] }),
      qc.invalidateQueries({ queryKey: ["live-enabled"] }),
    ]);
  }

  async function onConnect() {
    setBusy(true);
    setNotice(null);
    try {
      if (venue === "") return;
      if (venue === "wallet") {
        setVenueChosen(true);
        setScreen("strategy");
        return;
      }
      if (venue === "kraken") {
        const result = await connectKraken({ data: { accountLabel: "", apiKey, apiSecret: secret, allowlist: "" } });
        setNotice(result.detail);
        if (!result.ok) return;
      } else if (venue === "robinhood") {
        const result = await connectRh({ data: { apiKey, privateKey: secret } });
        setNotice(result.detail);
        if (!result.ok) return;
      }
      setApiKey("");
      setSecret("");
      setVenueChosen(true);
      await refresh();
      setScreen("strategy");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The venue was not connected.");
    } finally {
      setBusy(false);
    }
  }

  async function saveCurrent(): Promise<string | null> {
    if (strategyId === "short") {
      const created = await saveShort({ data: { params: { ...SHORT_DEFAULTS, stake_usd: stakeOf(draft) ?? SHORT_DEFAULTS.stake_usd } } });
      return created.id;
    }
    if (strategyId === "hedge" || strategyId === "hedge_flow") {
      const saved = await saveHedge({
        data: { variant: strategyId === "hedge_flow" ? "flow" : "full", venue: "kraken", params: {}, acknowledged: false },
      });
      if (!saved.ok) throw new Error(saved.reason);
      return saved.id;
    }
    if (strategyId === "pullback") {
      const patch = pullbackPatch(asRecord(PULLBACK_SPECS, draft), editing?.pullback ?? PULLBACK_DEFAULTS);
      if (editing && !copying) {
        const updated = await updatePullback({ data: { id: editing.id, ...patch } });
        if (!updated.ok) throw new Error(updated.reason);
        return editing.id;
      }
      const created = await savePullback({ data: patch as never });
      return created.id;
    }
    const presetId: PresetId = strategyId.startsWith("preset:") ? (strategyId.slice("preset:".length) as PresetId) : "balanced";
    const limits = defaultLimits(presetId);
    const stake = stakeOf(draft) ?? limits.stakeUsd;
    const daily = Math.max(Number(draft["daily_cap_usd"]) || limits.dailyCapUsd, stake);
    const base = presetRules(presetId, { stakeUsd: stake, dailyCapUsd: daily });
    const first = base[0];
    if (!first) throw new Error("Re-entry has no rules.");
    const numbered = setRuleNumbers(base, {
      spot_edge_floor_points: Number(draft["spot_edge_floor_points"] ?? first.spot_edge_floor_points ?? 1.5),
      stop_loss_pct: draft["stop_loss_pct"] === "" ? first.stop_loss_pct : Number(draft["stop_loss_pct"]),
      take_profit_pct: draft["take_profit_pct"] === "" || draft["take_profit_pct"] === "0" ? null : Number(draft["take_profit_pct"]),
      trailing_stop_pct: Number(draft["trailing_stop_pct"] ?? first.trailing_stop_pct ?? 3.5),
      max_stake_usd: stake,
      max_open_positions: Number(draft["max_open_positions"]) || first.max_open_positions || 1,
      daily_cap_usd: daily,
    });
    if (!numbered.ok) throw new Error(numbered.reason);
    if (editing && !copying && editing.kind === "reentry") {
      const updated = await updateReentry({ data: { id: editing.id, values: asRecord(REENTRY_PARAMS, draft) } });
      if (!updated.ok) throw new Error(updated.reason);
      return editing.id;
    }
    const created = await saveReentry({
      data: {
        name: "Re-entry strategy",
        source: "csv",
        rawCsv: presetCsv(presetId, { stakeUsd: stake, dailyCapUsd: daily }),
        rawText: null,
        rules: numbered.rules,
        category: "crypto",
      },
    });
    return created.id;
  }

  async function onStartPaper() {
    if (startChoice("paper", known.level.liveUnlocked).kind !== "paper") return;
    if (venue === "wallet") {
      setNotice("User Wallet stays fully manual. Pick Kraken or Robinhood to start on paper.");
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const id = await saveCurrent();
      if (!id) return;
      const result = await paper({ data: { strategyId: id, venue: paperVenue } });
      setNotice(result.detail);
      if (result.ok) {
        setEditing(null);
        setCopying(false);
        setScreen("home");
      }
      await refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Paper was not started.");
    } finally {
      setBusy(false);
    }
  }

  async function onGoLive() {
    if (startChoice("live", known.level.liveUnlocked).kind !== "live") return;
    if (venue === "wallet") {
      setNotice("User Wallet does not place live orders from this screen.");
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const id = await saveCurrent();
      if (!id) return;
      const result = await live({ data: { strategyId: id, venue: paperVenue, accepted: true } });
      setNotice(result.ok ? result.detail : result.blockers.join(" "));
      if (result.ok) setScreen("home");
      await refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Nothing was changed.");
    } finally {
      setBusy(false);
    }
  }

  async function startExisting(strategy: StoredStrategy) {
    if (venue === "wallet") return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await paper({ data: { strategyId: strategy.id, venue: paperVenue } });
      setNotice(result.detail);
      await refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Paper was not started.");
    } finally {
      setBusy(false);
    }
  }

  async function resume() {
    setBusy(true);
    try {
      await writeState({ data: { state: "running" } });
      await qc.invalidateQueries({ queryKey: ["trading-control"] });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Trading was not resumed.");
    } finally {
      setBusy(false);
    }
  }

  const switched = (setups.data ?? []).filter((row) => row.needsType);
  const tradingState = trading.data?.state ?? "running";
  const liveEnabled = liveQ.data?.liveEnabled === true;

  if (!wallet) {
    return <ConnectWalletScreen onConnect={() => requestWalletDialog()} />;
  }

  return (
    <div className="mt-4 grid gap-4">
      {!model.complete && <SetupChecklist model={model} showContinue={current === "checklist"} onContinue={() => model.nextScreen && setScreen(model.nextScreen)} />}
      {current === "venue" && (
        <ConnectVenueCard
          selected={venue}
          onSelect={setVenue}
          apiKey={apiKey}
          secret={secret}
          onApiKey={setApiKey}
          onSecret={setSecret}
          onPaste={(field) => {
            void navigator.clipboard?.readText().then((text) => {
              if (field === "key") setApiKey(text);
              else setSecret(text);
            }).catch(() => undefined);
          }}
          onConnect={() => void onConnect()}
          busy={busy}
          notice={notice}
        />
      )}
      {current === "strategy" && (
        <PickStrategyScreen
          venue={typeVenue}
          eligible={holderEligible(flowFacts)}
          strategyId={strategyId}
          onStrategy={(id) => {
            setStrategyId(id);
            if (id.startsWith("saved:")) {
              const found = strategies.find((item) => item.id === id.slice("saved:".length));
              if (found) setEditing(found);
            } else {
              setEditing(null);
            }
          }}
          onClearStrategy={() => {
            setStrategyId("");
            setEditing(null);
          }}
          tradingType={tradingType}
          onType={(id) => {
            const choice = choices.find((item) => item.id === id);
            if (choice && selectTradingType(choice, true)) setTradingType(id);
          }}
          onClearType={() => setTradingType("")}
          typeChoices={choices}
          saved={strategies.map((item) => ({
            id: `saved:${item.id}`,
            name: item.name,
            summary: item.kind,
            how: item.rawText ?? "",
            paperOnly: item.paperOnly === true || item.kind === "short",
            unavailable: !holderEligible(flowFacts),
            tag: item.kind === "short" ? "PAPER ONLY" : "",
          }))}
          onContinue={() => {
            setStrategyChosen(true);
            setCopying(false);
            const kind = strategyId === "pullback" ? "pullback" : "reentry";
            loadDraft(kind, editing);
            setScreen("settings");
          }}
        />
      )}
      {current === "settings" && (
        <KeySettingsScreen
          strategy={{
            ...flowStrategy(strategyId === "pullback" ? "pullback" : "reentry"),
            name: choiceById(strategyId, typeVenue, holderEligible(flowFacts))?.name ?? editing?.name ?? "Strategy",
            summary: choiceById(strategyId, typeVenue, holderEligible(flowFacts))?.summary ?? "",
            rules: choiceById(strategyId, typeVenue, holderEligible(flowFacts))?.how ?? "",
          }}
          paperOnly={isPaperOnlyChoice(strategyId) || editing?.kind === "short"}
          split={split}
          draft={draft}
          onDraft={(key, value) => setDraft((prev) => ({ ...prev, [key]: value }))}
          stake={stakeOf(draft)}
          venueLabel={paperVenue === "robinhood" ? "Robinhood" : "Kraken"}
          tradingType={tradingType || "crypto_spot"}
          liveUnlocked={known.level.liveUnlocked}
          onStartPaper={() => void onStartPaper()}
          onGoLive={() => void onGoLive()}
          busy={busy}
          notice={notice}
        />
      )}
      {(current === "home" || model.complete) && (
        <StrategyHome
          onNew={() => {
            setEditing(null);
            setCopying(false);
            setScreen(flowFacts.venueConnected ? "strategy" : "venue");
          }}
        >
          {strategies.map((strategy) => (
            <ListedStrategy
              key={strategy.id}
              strategy={strategy}
              liveEnabled={liveEnabled}
              tradingState={tradingState}
              venueLabel={paperVenue === "robinhood" ? "Robinhood" : "Kraken"}
              onMain={(chip) => {
                if (chip === "Paused") void resume();
                else if (chip === "Off") void startExisting(strategy);
                else if (chip === "Live") {
                  setBusy(true);
                  void stop()
                    .then((result) => setNotice(result.detail))
                    .catch((error: unknown) => setNotice(error instanceof Error ? error.message : "Live was not stopped."))
                    .finally(() => {
                      setBusy(false);
                      void refresh();
                    });
                } else onDisarm(strategy.id, strategy.mode);
              }}
              onEdit={() => {
                const kind: HouseStrategyId = strategy.kind === "pullback" ? "pullback" : "reentry";
                setEditing(strategy);
                setCopying(false);
                setStrategyId(kind);
                loadDraft(kind, strategy);
                setScreen("settings");
              }}
              onCopy={() => {
                const kind: HouseStrategyId = strategy.kind === "pullback" ? "pullback" : "reentry";
                setEditing(strategy);
                setCopying(true);
                setStrategyId(kind);
                loadDraft(kind, strategy);
                setScreen("settings");
              }}
              onTurnOff={() => onDisarm(strategy.id, strategy.mode)}
              rawRules={renderRules(strategy)}
            />
          ))}
          {strategies.length === 0 && <p className="text-sm text-ink-muted">No strategy saved yet.</p>}
        </StrategyHome>
      )}
      {switched.map((row) => (
        <StrategyRow
          key={row.id}
          name={row.label}
          chip="Off"
          summary="Switched off · pick an available type"
          line={WAITING_LINE}
          onMain={() => setTypeSetup(row.id)}
          onEdit={() => setTypeSetup(row.id)}
          onCopy={() => setTypeSetup(row.id)}
          onTurnOff={() => setTypeSetup(null)}
          edit={
            typeSetup === row.id ? (
              <UnavailableTypePrompt
                choices={choices}
                venue={typeVenue}
                pathSelectable
                selectedId={pickedType}
                onSelect={(id) => {
                  setPickedType(id);
                  void (async () => {
                    const next = configWithType(row.config, id);
                    const parsed = holderStrategySchema.safeParse(next);
                    if (!parsed.success) {
                      setNotice(parsed.error.issues[0]?.message ?? "Pick an available trading type.");
                      return;
                    }
                    setBusy(true);
                    try {
                      await saveSetup({ data: parsed.data });
                      setNotice("Saved. Nothing is trading until you start it on paper.");
                      setTypeSetup(null);
                      await refresh();
                    } catch (error) {
                      setNotice(error instanceof Error ? error.message : "That type was not saved.");
                    } finally {
                      setBusy(false);
                    }
                  })();
                }}
              />
            ) : null
          }
        />
      ))}
      {notice && current !== "venue" && current !== "settings" && <p className="text-sm" role="status">{notice}</p>}
    </div>
  );
}

function ListedStrategy({
  strategy,
  liveEnabled,
  tradingState,
  venueLabel,
  onMain,
  onEdit,
  onCopy,
  onTurnOff,
  rawRules,
}: {
  strategy: StoredStrategy;
  liveEnabled: boolean;
  tradingState: "running" | "paused" | "stopped";
  venueLabel: string;
  onMain: (chip: ReturnType<typeof statusChip>) => void;
  onEdit: () => void;
  onCopy: () => void;
  onTurnOff: () => void;
  rawRules: ReactNode;
}) {
  const read = useServerFn(getSweepPanel);
  const kind = strategy.kind === "pullback" ? "pullback" : strategy.kind === "reentry" ? "reentry" : null;
  const query = useQuery({
    queryKey: ["back2future", kind],
    queryFn: () => read({ data: { strategy: kind === "pullback" ? "pullback" : "reentry" } }),
    enabled: kind !== null,
    staleTime: 60_000,
    retry: false,
  });
  const panel = query.data?.panel;
  const chip = statusChip({
    armed: strategy.armed,
    paperOnly: strategy.paperOnly === true,
    liveEnabled,
    tradingState,
  });
  return (
    <StrategyRow
      name={strategy.name}
      chip={chip}
      summary={rowSummary(strategy.rules[0]?.max_stake_usd ?? null, venueLabel, "Crypto Spot")}
      line={statusLine(panel?.available ? panel.passing > 0 : null)}
      onMain={() => onMain(chip)}
      onEdit={onEdit}
      onCopy={onCopy}
      onTurnOff={onTurnOff}
      rawRules={rawRules}
    />
  );
}

function configWithType(config: unknown, type: TradingTypeId): unknown {
  if (!config || typeof config !== "object") return config;
  const row: Record<string, unknown> = { ...(config as Record<string, unknown>), armed: false, active: false };
  const wallet = row["wallet"];
  if (row["through"] === "wallet" && wallet && typeof wallet === "object") {
    row["wallet"] = { ...(wallet as Record<string, unknown>), type };
  } else {
    row["tradingType"] = type;
  }
  return row;
}
