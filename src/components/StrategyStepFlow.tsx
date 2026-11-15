import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState, type ReactNode } from "react";

import {
  DESK_PATH_COPY,
  LIVE_OFF_NOTE,
  OBJECTIVE_CHOICES,
  PAPER_ARM_NOTE,
  THINK_TANK_NOTE,
  VENUE_PATHS,
  WALLET_ARM_NOTE,
  holderStrategySchema,
  savedSetupLabel,
  venueById,
  venueSelectable,
  type ObjectiveId,
  type SelectableVenue,
  type SpotLimits,
  type WalletSetup,
} from "@/domain/holder-strategy";
import { WALLET_CHAINS, leverageCeiling, routeFor, type WalletChain } from "@/domain/live-route";
import { venueLabel, type NonSpotStyle } from "@/domain/style-rules";
import {
  selectTradingType,
  tradingFactsFrom,
  tradingTypeChoices,
  tradingTypeLabel,
  toLiveRouteType,
  UNAVAILABLE_SETUP_PROMPT,
  type TradingTypeChoice,
  type TradingTypeId,
} from "@/domain/trading-types";
import {
  armHolderStrategySetup,
  readHolderStrategySetups,
  readStrategyArmEligibility,
  saveHolderStrategySetup,
} from "@/lib/holder-strategy.functions";
import { submitLiveRoute } from "@/lib/live-route.functions";
import { venueTabClass } from "@/lib/venue-style";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

const STYLE_OF: Partial<Record<string, NonSpotStyle>> = {
  margin: "margin",
  options: "options",
  futures: "futures",
  perpetuals: "perps",
};
const SPOT_CANDLES = ["15m", "1h", "4h"] as const;
const WALLET_CANDLES = ["1m", "5m", "15m", "1h", "4h", "1d"] as const;

const EMPTY_SPOT: SpotLimits = {
  asset: "BTC",
  direction: "long",
  entry: { logic: "mean", rsi: "30", candle: "1h", lookback: "20" },
  size: { stake: "10", dailyCap: "50", maxOpen: "3" },
  exits: { tp: "7", sl: "3.5", trail: "3.5", hold: "48" },
};
const EMPTY_WALLET: WalletSetup = {
  asset: "ETH",
  direction: "long",
  chain: "base",
  type: "crypto_spot",
  entry: { logic: "mean", rsi: "30", candle: "1h", lookback: "20" },
  size: { stake: "10", dailyCap: "50", maxOpen: "3", leverage: "1" },
  exits: { tp: "7", sl: "3.5", trail: "3.5", hold: "48" },
};

/** The seven trading types. Greyed rows stay visible and do not select. */
export function TradingTypeOptions({
  label,
  choices,
  venue,
  pathSelectable,
  selectedId,
  onSelect,
  onClear,
}: {
  label: string;
  choices: readonly TradingTypeChoice[];
  venue: string;
  pathSelectable: boolean;
  selectedId: string;
  onSelect: (id: TradingTypeId) => void;
  onClear?: () => void;
}) {
  const taken = selectedId !== "";
  return (
    <div role="listbox" aria-label={label} className="mt-2 grid gap-1">
      {choices.map((choice) => {
        const selected = taken && selectedId === choice.id;
        const grey = !selected && (!pathSelectable || choice.disabled || taken);
        return (
          <div key={choice.id} className="flex items-center gap-2">
            <button
              type="button"
              role="option"
              aria-selected={selected}
              aria-disabled={grey || selected}
              disabled={grey || selected}
              tabIndex={grey ? -1 : 0}
              onClick={() => {
                if (selected || grey) return;
                const picked = selectTradingType(choice, pathSelectable);
                if (picked) onSelect(picked);
              }}
              className={cn(
                "min-h-11 flex-1 appearance-none border-2 border-line px-3 py-2 text-left font-mono text-sm",
                grey ? "cursor-not-allowed bg-sunk text-ink-muted" : venueTabClass(venue),
              )}
            >
              {choice.label}
              {selected ? " ✓" : ""}
            </button>
            {selected && onClear ? (
              <button type="button" className="min-h-11 appearance-none border-0 bg-transparent px-2 text-sm text-[#f5c518] underline" onClick={onClear}>
                Change
              </button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function Sel({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: readonly { v: string; l: string; disabled?: boolean }[];
}) {
  return (
    <label className="mt-3 block">
      <span className="stencil text-ink-muted">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 block w-full border-2 border-line bg-paper p-2 font-mono text-xs"
      >
        <option value="">Choose…</option>
        {options.map((o) => (
          <option key={o.v} value={o.v} disabled={o.disabled}>
            {o.l}
          </option>
        ))}
      </select>
    </label>
  );
}
function Num({
  label,
  value,
  onChange,
  max,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  max?: number;
}) {
  return (
    <label className="block">
      <span className="stencil text-[10px] text-ink-muted">{label}</span>
      <input
        type="number"
        min={0}
        {...(max ? { max } : {})}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 block w-full border-2 border-line bg-paper p-2 font-mono text-xs"
      />
    </label>
  );
}

/** Account builder: Objective, Venue, limits, Review, Save, Paper or Live, Arm. */
export function StrategyStepFlow({
  assets,
  filePicker,
}: {
  assets: readonly string[];
  filePicker: ReactNode;
}) {
  const qc = useQueryClient();
  const readSetups = useServerFn(readHolderStrategySetups);
  const readEligibility = useServerFn(readStrategyArmEligibility);
  const saveSetup = useServerFn(saveHolderStrategySetup);
  const armSetup = useServerFn(armHolderStrategySetup);
  const fresh = { staleTime: 0, refetchOnMount: "always" as const, refetchOnWindowFocus: true };
  const setups = useQuery({
    queryKey: ["holder-strategy-setups"],
    queryFn: () => readSetups(),
    ...fresh,
  });
  const eligibility = useQuery({
    queryKey: ["strategy-arm-eligibility"],
    queryFn: () => readEligibility(),
    ...fresh,
  });
  const facts = tradingFactsFrom(eligibility.data);

  const [objective, setObjective] = useState<ObjectiveId | "">("");
  const [userPath, setUserPath] = useState<"build" | "upload">("build");
  const [venue, setVenue] = useState<SelectableVenue | "">("");
  const [tradingType, setTradingType] = useState<TradingTypeId | "">("");
  const [spot, setSpot] = useState<SpotLimits>(EMPTY_SPOT);
  const [wallet, setWallet] = useState<WalletSetup>(EMPTY_WALLET);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [saveMessage, setSaveMessage] = useState("");
  const [paperChosen, setPaperChosen] = useState(false);
  const [armMessage, setArmMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [pathId, setPathId] = useState<string>("");
  const [liveMessage, setLiveMessage] = useState("");
  const goLive = useServerFn(submitLiveRoute);
  async function onGoLive() {
    if (!venue || tradingType === "") return;
    const liveType = toLiveRouteType(tradingType);
    if (!liveType) {
      setLiveMessage(UNAVAILABLE_SETUP_PROMPT);
      return;
    }
    setBusy(true);
    try {
      const r = await goLive({
        data:
          venue === "wallet"
            ? {
                mode: "wallet",
                chain: wallet.chain,
                type: liveType,
                leverage: Number(wallet.size.leverage) || 1,
              }
            : { mode: venue, type: liveType, leverage: 1 },
      });
      setLiveMessage(r.allowed ? r.note : `Blocked: ${r.reasons.join(" ")}`);
    } catch (e) {
      setLiveMessage(e instanceof Error ? e.message : "Go live failed.");
    } finally {
      setBusy(false);
    }
  }

  const spotAssets = assets.filter(
    (a): a is SpotLimits["asset"] => a === "BTC" || a === "ETH" || a === "SOL",
  );
  const payload =
    venue === "wallet" && tradingType !== ""
      ? {
          source: "user" as const,
          objective: "user" as const,
          strategyId: "",
          through: "wallet" as const,
          tradingType: null,
          limits: null,
          wallet: { ...wallet, type: tradingType },
        }
      : (venue === "kraken" || venue === "robinhood") && tradingType === "crypto_spot"
        ? {
            source: "user" as const,
            objective: "user" as const,
            strategyId: "",
            through: venue,
            tradingType: "crypto_spot" as const,
            limits: spot,
            wallet: null,
          }
        : null;
  const parsed = payload ? holderStrategySchema.safeParse(payload) : null;
  const spotPage = venue === "kraken" || venue === "robinhood";
  const assetOk = !spotPage || spotAssets.includes(spot.asset);
  const ready = parsed?.success === true && assetOk;
  const issue =
    parsed && !parsed.success ? (parsed.error.issues[0]?.message ?? "Check the fields.") : null;

  function clearArm() {
    setSavedId(null);
    setSaveMessage("");
    setPaperChosen(false);
    setArmMessage("");
  }
  function patchSpot(patch: Partial<SpotLimits>) {
    clearArm();
    setSpot((prev) => ({ ...prev, ...patch }));
  }
  function patchWallet(patch: Partial<WalletSetup>) {
    clearArm();
    setWallet((prev) => ({ ...prev, ...patch }));
  }

  const liveType = toLiveRouteType(wallet.type);
  const walletStyle = liveType ? STYLE_OF[liveType] : undefined;
  const cap = leverageCeiling((liveType && routeFor("wallet", liveType)) || "wallet_spot");
  const lev = Number(wallet.size.leverage) || 1;
  const paperAllowed = eligibility.data?.paper === true;
  const paperReason = eligibility.isError
    ? "Paper eligibility could not be read."
    : (eligibility.data?.reason ??
      (eligibility.isLoading ? "Checking whether this account can paper trade." : null));

  async function onSave() {
    if (!payload || !ready) return;
    setBusy(true);
    try {
      const row = await saveSetup({ data: payload });
      setSavedId(row.id);
      setPaperChosen(false);
      setArmMessage("");
      setSaveMessage("Saved to your account. Nothing was armed and no order was placed.");
      await qc.invalidateQueries({ queryKey: ["holder-strategy-setups"] });
    } catch (e) {
      setSavedId(null);
      setSaveMessage(e instanceof Error ? e.message : "Save failed.");
    } finally {
      setBusy(false);
    }
  }

  async function onArm() {
    if (!savedId || !paperChosen || !paperAllowed) return;
    setBusy(true);
    try {
      const result = await armSetup({ data: { id: savedId } });
      setArmMessage(result.detail);
      await qc.invalidateQueries({ queryKey: ["holder-strategy-setups"] });
    } catch (e) {
      setArmMessage(e instanceof Error ? e.message : "Arm failed. Nothing was placed.");
    } finally {
      setBusy(false);
    }
  }

  function applySaved(row: { id: string; config: unknown; needsType?: boolean }) {
    if (row.needsType) {
      clearArm();
      setVenue("");
      setPathId("");
      setTradingType("");
      setSaveMessage(UNAVAILABLE_SETUP_PROMPT);
      return;
    }
    const next = holderStrategySchema.safeParse(row.config);
    if (!next.success || !venueSelectable(next.data.through)) {
      clearArm();
      setVenue("");
      setPathId("");
      setTradingType("");
      setSaveMessage(UNAVAILABLE_SETUP_PROMPT);
      return;
    }
    setVenue(next.data.through);
    setPathId(next.data.through);
    if (next.data.limits) setSpot(next.data.limits);
    if (next.data.wallet) setWallet(next.data.wallet);
    setTradingType(
      next.data.through === "wallet"
        ? (next.data.wallet?.type ?? "")
        : (next.data.tradingType ?? "crypto_spot"),
    );
    setSavedId(row.id);
    setSaveMessage("Loaded from your account. Save again if you change it. Nothing is armed yet.");
    setPaperChosen(false);
    setArmMessage("");
  }

  function chooseType(path: (typeof VENUE_PATHS)[number], type: TradingTypeId) {
    if (!path.selectable || !venueSelectable(path.id)) return;
    clearArm();
    setPathId(path.id);
    setVenue(path.id);
    setTradingType(type);
    if (path.id === "wallet") {
      setWallet((prev) => ({ ...prev, type, size: { ...prev.size, leverage: "1" } }));
    }
  }

  const showVenue = (objective === "user" && userPath === "build") || objective === "saved";
  const limits = venue === "kraken" || venue === "robinhood" ? spot : null;

  return (
    <div>
      <p className="stencil text-ink-muted">1. Objective</p>
      <div className="mt-2 grid gap-2 sm:grid-cols-3">
        {OBJECTIVE_CHOICES.map((o) => {
          const selected = objective === o.id;
          const grey = objective !== "" && !selected;
          return (
            <div key={o.id} className="flex items-center gap-2">
              <button
                type="button"
                aria-pressed={selected}
                aria-disabled={grey || selected}
                disabled={grey || selected}
                onClick={() => {
                  if (selected) return;
                  setObjective(o.id);
                  setUserPath("build");
                  clearArm();
                  setVenue("");
                  setTradingType("");
                }}
                className={cn(
                  "flex-1 border-2 border-line p-2 text-left font-mono text-xs",
                  grey ? "cursor-not-allowed bg-sunk text-ink-muted" : objective === o.id ? "bg-ink text-paper" : "bg-paper",
                )}
              >
                {o.label}
                {selected ? " ✓" : ""}
              </button>
              {selected ? (
                <button type="button" className="min-h-11 appearance-none border-0 bg-transparent px-2 text-sm text-[#f5c518] underline" onClick={() => { setObjective(""); setVenue(""); setTradingType(""); }}>
                  Change
                </button>
              ) : null}
            </div>
          );
        })}
      </div>

      {objective === "think_tank" && (
        <p className="mt-3 border-2 border-line-soft p-2 font-mono text-xs">{THINK_TANK_NOTE}</p>
      )}

      {objective === "user" && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            aria-pressed={userPath === "build"}
            onClick={() => setUserPath("build")}
            className={cn(
              "stencil border-2 border-line px-3 py-2 text-xs",
              userPath === "build" ? "bg-ink text-paper" : "bg-paper",
            )}
          >
            Build in this page
          </button>
          <button
            type="button"
            aria-pressed={userPath === "upload"}
            onClick={() => {
              setUserPath("upload");
              clearArm();
              setVenue("");
              setTradingType("");
            }}
            className={cn(
              "stencil border-2 border-line px-3 py-2 text-xs",
              userPath === "upload" ? "bg-ink text-paper" : "bg-paper",
            )}
          >
            Upload
          </button>
        </div>
      )}
      {objective === "user" && userPath === "upload" && <div className="mt-3">{filePicker}</div>}

      {objective === "saved" && (
        <div className="mt-3">
          {setups.isLoading && (
            <p className="font-mono text-xs text-ink-muted">Reading saved setups.</p>
          )}
          {setups.isError && (
            <p className="font-mono text-xs text-tie">Saved setups could not be read.</p>
          )}
          {setups.data && setups.data.length === 0 && (
            <p className="font-mono text-xs text-ink-muted">None saved on this account yet.</p>
          )}
          <div className="mt-2 grid gap-2">
            {(setups.data ?? []).map((row) => (
              <button
                key={row.id}
                type="button"
                aria-pressed={savedId === row.id}
                onClick={() => applySaved(row)}
                className={cn(
                  "border-2 border-line p-2 text-left font-mono text-xs",
                  savedId === row.id ? "bg-ink text-paper" : "bg-paper",
                )}
              >
                {savedSetupLabel(row.config)}
                {!row.needsType &&
                row.config &&
                typeof row.config === "object" &&
                (row.config as { armed?: boolean }).armed
                  ? " · armed"
                  : ""}
                {row.needsType ? (
                  <span className="mt-1 block">{UNAVAILABLE_SETUP_PROMPT}</span>
                ) : null}
              </button>
            ))}
          </div>
        </div>
      )}

      {showVenue && (
        <fieldset className="mt-4">
          <legend className="stencil text-ink-muted">2. Venue</legend>
          <div className="mt-2 grid gap-2">
            {VENUE_PATHS.map((path) => {
              const selected = pathId === path.id;
              const lockedOut = pathId !== "" && !selected;
              const choices = tradingTypeChoices({
                venue: path.id,
                keys: facts.keys,
                level: facts.level,
              });
              return (
                <div key={path.id} className="border-2 border-line p-2">
                  {path.selectable ? (
                    <div
                      className={cn(
                        "p-1 text-left font-mono text-xs",
                        selected ? venueTabClass(path.id) : "bg-paper",
                      )}
                    >
                      <span className="stencil">{path.label}{selected ? " ✓" : ""}</span>
                      <span className="mt-1 block text-[11px]">{path.detail}</span>
                      {selected ? (
                        <button type="button" className="mt-1 min-h-11 appearance-none border-0 bg-transparent px-2 text-sm text-[#f5c518] underline" onClick={() => { setPathId(""); setVenue(""); setTradingType(""); }}>
                          Change
                        </button>
                      ) : null}
                    </div>
                  ) : (
                    <button
                      type="button"
                      aria-disabled="true"
                      disabled
                      className="w-full cursor-not-allowed bg-sunk p-1 text-left font-mono text-xs text-ink-muted"
                    >
                      <span className="stencil">{path.label}</span>
                      <span className="mt-1 block text-[11px]">{path.detail}</span>
                    </button>
                  )}
                  <TradingTypeOptions
                    label={`${path.label} trading type`}
                    choices={choices}
                    venue={path.id}
                    pathSelectable={path.selectable && !lockedOut}
                    selectedId={selected ? tradingType : ""}
                    onSelect={(type) => chooseType(path, type)}
                  />
                </div>
              );
            })}
          </div>
        </fieldset>
      )}

      {(venue === "kraken" || venue === "robinhood") && tradingType === "crypto_spot" && (
        <div className="mt-4">
          <p className="stencil text-ink-muted">3. Strategy and risk limits</p>
          <p className="mt-2 border-2 border-line-soft p-2 font-mono text-xs">{DESK_PATH_COPY}</p>
          {spotAssets.length === 0 ? (
            <p className="mt-2 font-mono text-xs text-ink-muted">
              No desk asset is available on this page.
            </p>
          ) : (
            <Sel
              label="Asset"
              value={spot.asset}
              onChange={(v) => patchSpot({ asset: v as SpotLimits["asset"] })}
              options={spotAssets.map((a) => ({ v: a, l: a }))}
            />
          )}
          <Sel
            label="Direction"
            value={spot.direction}
            onChange={(v) => patchSpot({ direction: v as SpotLimits["direction"] })}
            options={[
              { v: "long", l: "Long" },
              { v: "short", l: "Short" },
            ]}
          />
          <Sel
            label="Entry"
            value={spot.entry.logic}
            onChange={(v) =>
              patchSpot({ entry: { ...spot.entry, logic: v as SpotLimits["entry"]["logic"] } })
            }
            options={[
              { v: "rsi", l: "RSI level" },
              { v: "mean", l: "Distance from the mean" },
              { v: "breakout", l: "Breakout" },
            ]}
          />
          {spot.entry.logic === "rsi" && (
            <div className="mt-2">
              <Num
                label="RSI level"
                value={spot.entry.rsi}
                onChange={(v) => patchSpot({ entry: { ...spot.entry, rsi: v } })}
              />
            </div>
          )}
          <div className="mt-2 grid grid-cols-2 gap-2">
            <label className="block">
              <span className="stencil text-[10px] text-ink-muted">Candle size</span>
              <select
                value={spot.entry.candle}
                onChange={(e) =>
                  patchSpot({
                    entry: {
                      ...spot.entry,
                      candle: e.target.value as SpotLimits["entry"]["candle"],
                    },
                  })
                }
                className="mt-1 block w-full border-2 border-line bg-paper p-2 font-mono text-xs"
              >
                {SPOT_CANDLES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <Num
              label="Lookback (candles)"
              value={spot.entry.lookback}
              onChange={(v) => patchSpot({ entry: { ...spot.entry, lookback: v } })}
            />
          </div>
          <p className="stencil mt-3 text-ink-muted">Size and risk</p>
          <div className="mt-1 grid grid-cols-3 gap-2">
            <Num
              label="Max stake $"
              value={spot.size.stake}
              onChange={(v) => patchSpot({ size: { ...spot.size, stake: v } })}
            />
            <Num
              label="Daily cap $"
              value={spot.size.dailyCap}
              onChange={(v) => patchSpot({ size: { ...spot.size, dailyCap: v } })}
            />
            <Num
              label="Max open positions"
              value={spot.size.maxOpen}
              onChange={(v) => patchSpot({ size: { ...spot.size, maxOpen: v } })}
            />
          </div>
          <p className="stencil mt-3 text-ink-muted">Exits</p>
          <div className="mt-1 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Num
              label="Take profit %"
              value={spot.exits.tp}
              onChange={(v) => patchSpot({ exits: { ...spot.exits, tp: v } })}
            />
            <Num
              label="Stop loss %"
              value={spot.exits.sl}
              onChange={(v) => patchSpot({ exits: { ...spot.exits, sl: v } })}
            />
            <Num
              label="Trailing stop %"
              value={spot.exits.trail}
              onChange={(v) => patchSpot({ exits: { ...spot.exits, trail: v } })}
            />
            <Num
              label="Max hold (hours)"
              value={spot.exits.hold}
              onChange={(v) => patchSpot({ exits: { ...spot.exits, hold: v } })}
            />
          </div>
        </div>
      )}

      {venue === "wallet" && tradingType !== "" && (
        <div className="mt-4">
          <p className="stencil text-ink-muted">3. Strategy and risk limits</p>
          <p className="mt-2 border-2 border-line-soft p-2 font-mono text-xs">
            User Wallet stays fully manual. Fill the chain and trading type, then the strategy and
            risk limits. {DESK_PATH_COPY}
          </p>
          <Sel
            label="Chain"
            value={wallet.chain}
            onChange={(v) => {
              const chain = v as WalletChain;
              const nextType =
                tradingType === "crypto_margin" && chain === "robinhood_chain"
                  ? "crypto_spot"
                  : tradingType || wallet.type;
              if (nextType) setTradingType(nextType);
              patchWallet({ chain, type: nextType || wallet.type });
            }}
            options={WALLET_CHAINS.map((c) => ({ v: c.id, l: c.label }))}
          />
          <p className="mt-1 font-mono text-[11px] text-ink-muted">
            Venue:{" "}
            {walletStyle ? venueLabel({ style: walletStyle, mode: "wallet" }) : "Your wallet"}
          </p>
          <Sel
            label="Asset"
            value={wallet.asset}
            onChange={(v) => patchWallet({ asset: v })}
            options={(assets.length > 0 ? assets : ["BTC", "ETH", "SOL"]).map((a) => ({
              v: a,
              l: a,
            }))}
          />
          <Sel
            label="Direction"
            value={wallet.direction}
            onChange={(v) => patchWallet({ direction: v as WalletSetup["direction"] })}
            options={[
              { v: "long", l: "Long" },
              { v: "short", l: "Short" },
            ]}
          />
          <Sel
            label="Entry"
            value={wallet.entry.logic}
            onChange={(v) =>
              patchWallet({ entry: { ...wallet.entry, logic: v as WalletSetup["entry"]["logic"] } })
            }
            options={[
              { v: "rsi", l: "RSI level" },
              { v: "mean", l: "Distance from the mean" },
              { v: "breakout", l: "Breakout" },
            ]}
          />
          {wallet.entry.logic === "rsi" && (
            <div className="mt-2">
              <Num
                label="RSI level"
                value={wallet.entry.rsi}
                onChange={(v) => patchWallet({ entry: { ...wallet.entry, rsi: v } })}
              />
            </div>
          )}
          <div className="mt-2 grid grid-cols-2 gap-2">
            <label className="block">
              <span className="stencil text-[10px] text-ink-muted">Candle size</span>
              <select
                value={wallet.entry.candle}
                onChange={(e) =>
                  patchWallet({
                    entry: {
                      ...wallet.entry,
                      candle: e.target.value as WalletSetup["entry"]["candle"],
                    },
                  })
                }
                className="mt-1 block w-full border-2 border-line bg-paper p-2 font-mono text-xs"
              >
                {WALLET_CANDLES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <Num
              label="Lookback (candles)"
              value={wallet.entry.lookback}
              onChange={(v) => patchWallet({ entry: { ...wallet.entry, lookback: v } })}
            />
          </div>
          <p className="stencil mt-3 text-ink-muted">Size and risk</p>
          <div className="mt-1 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Num
              label="Max stake $"
              value={wallet.size.stake}
              onChange={(v) => patchWallet({ size: { ...wallet.size, stake: v } })}
            />
            <Num
              label="Daily cap $"
              value={wallet.size.dailyCap}
              onChange={(v) => patchWallet({ size: { ...wallet.size, dailyCap: v } })}
            />
            <Num
              label="Max open positions"
              value={wallet.size.maxOpen}
              onChange={(v) => patchWallet({ size: { ...wallet.size, maxOpen: v } })}
            />
            {cap !== null ? (
              <label className="block">
                <span className="stencil text-[10px] text-ink-muted">Leverage {lev}x</span>
                <input
                  type="range"
                  min={1}
                  max={cap}
                  step={1}
                  value={lev}
                  onChange={(e) =>
                    patchWallet({ size: { ...wallet.size, leverage: e.target.value } })
                  }
                  className="mt-3 block w-full"
                />
              </label>
            ) : (
              <Num
                label="Leverage"
                value={wallet.size.leverage}
                onChange={(v) => patchWallet({ size: { ...wallet.size, leverage: v } })}
              />
            )}
          </div>
          <p className="stencil mt-3 text-ink-muted">Exits</p>
          <div className="mt-1 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Num
              label="Take profit %"
              value={wallet.exits.tp}
              onChange={(v) => patchWallet({ exits: { ...wallet.exits, tp: v } })}
            />
            <Num
              label="Stop loss %"
              value={wallet.exits.sl}
              onChange={(v) => patchWallet({ exits: { ...wallet.exits, sl: v } })}
            />
            <Num
              label="Trailing stop %"
              value={wallet.exits.trail}
              onChange={(v) => patchWallet({ exits: { ...wallet.exits, trail: v } })}
            />
            <Num
              label="Max hold (hours)"
              value={wallet.exits.hold}
              onChange={(v) => patchWallet({ exits: { ...wallet.exits, hold: v } })}
            />
          </div>
        </div>
      )}

      {ready && payload && (
        <div className="mt-4 border-2 border-line p-3">
          <h3 className="text-lg">4. Review</h3>
          <ul className="mt-1 font-mono text-xs">
            <li>Objective: User Strategy</li>
            <li>Venue: {venueById(payload.through)?.label}</li>
            {limits && (
              <li>
                {limits.asset} {limits.direction}, {limits.entry.logic}, {limits.entry.candle},
                stake ${limits.size.stake}, daily ${limits.size.dailyCap}, TP {limits.exits.tp}% SL{" "}
                {limits.exits.sl}% trail {limits.exits.trail}%
              </li>
            )}
            {payload.wallet && (
              <li>
                {payload.wallet.asset} {payload.wallet.direction},{" "}
                {WALLET_CHAINS.find((c) => c.id === payload.wallet?.chain)?.label},{" "}
                {tradingTypeLabel(payload.wallet.type)}, stake ${payload.wallet.size.stake}, {lev}x,
                TP {payload.wallet.exits.tp}% SL {payload.wallet.exits.sl}% trail{" "}
                {payload.wallet.exits.trail}%
              </li>
            )}
            <li>{DESK_PATH_COPY}</li>
          </ul>
          <Button
            type="button"
            onClick={() => void onSave()}
            disabled={busy}
            variant="outline"
            className="stencil mt-2 rounded-none"
          >
            5. Save
          </Button>
          {saveMessage && (
            <p role="status" className="mt-2 font-mono text-xs">
              {saveMessage}
            </p>
          )}
          {savedId && (
            <div className="mt-4">
              <p className="stencil text-ink-muted">6. Paper or Live</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!paperAllowed || busy}
                  onClick={() => setPaperChosen(true)}
                  className="stencil border-2 border-line bg-paper px-3 py-2 text-xs disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Paper
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onGoLive()}
                  className="stencil border-2 border-line bg-paper px-3 py-2 text-xs disabled:opacity-50"
                >
                  Go live
                </button>
              </div>
              <p className="mt-2 font-mono text-[11px] text-ink-muted">
                {LIVE_OFF_NOTE} {paperAllowed ? PAPER_ARM_NOTE : paperReason}
              </p>
              {paperChosen && paperAllowed && (
                <div className="mt-3">
                  <p className="stencil text-ink-muted">7. Arm</p>
                  <p className="mt-1 font-mono text-[11px] text-ink-muted">
                    {venue === "wallet"
                      ? WALLET_ARM_NOTE
                      : "Arm arms this one setup and disarms any other. It wires Kraken or Robinhood to the scheduler and the paper engine."}
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onArm()}
                    className="stencil mt-2 border-2 border-line bg-paper px-3 py-2 text-xs disabled:opacity-50"
                  >
                    Arm
                  </button>
                </div>
              )}
              {liveMessage && (
                <p role="status" className="mt-2 font-mono text-xs">
                  {liveMessage}
                </p>
              )}
              {armMessage && (
                <p role="status" className="mt-2 font-mono text-xs">
                  {armMessage}
                </p>
              )}
            </div>
          )}
        </div>
      )}
      {!ready && issue && venue !== "" && (
        <p className="mt-3 font-mono text-xs text-tie">{issue}</p>
      )}
    </div>
  );
}
