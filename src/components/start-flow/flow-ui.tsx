import { useState, type ReactNode } from "react";

import { ChoiceDropdown, LockedChoices, UsdAmount } from "@/components/ChoiceLock";
import {
  AGENTS_HREF,
  CONNECT_HEADING,
  CONNECT_LINE,
  EXIT_AGREEMENT,
  FLOW_VENUES,
  LIVE_BUTTON,
  LIVE_TITLE,
  PAPER_BUTTON,
  builtinChoices,
  connectLabel,
  liveSummary,
  presetChoices,
  rowButton,
  startChoice,
  stepMark,
  type BuiltInStrategyId,
  type ChecklistModel,
  type DraftValue,
  type FlowStrategy,
  type FlowVenueId,
  type SettingsSplit,
  type StatusChip,
  type StrategyChoice,
} from "@/domain/start-flow";
import { TradingTypeOptions } from "@/components/StrategyStepFlow";
import { UNAVAILABLE_SETUP_PROMPT, type TradingTypeChoice, type TradingTypeId } from "@/domain/trading-types";
import { venueTabClass } from "@/lib/venue-style";
import { cn } from "@/lib/utils";

const CARD = "start-card rounded-2xl border border-line bg-sunk p-4 text-sm text-ink";
const PRIMARY = "min-h-11 w-full rounded-lg bg-[#f5c518] px-4 text-sm font-semibold text-black disabled:opacity-40";
const SECONDARY = "min-h-11 w-full rounded-lg border border-line bg-transparent px-4 text-sm text-ink disabled:opacity-40";
const FIELD = "mt-1 block w-full min-h-11 rounded-lg border border-line bg-paper px-3 text-base text-ink";

export function ConnectWalletScreen({ onConnect }: { onConnect: () => void }) {
  return (
    <section className={cn(CARD, "mx-auto max-w-md")} aria-label="Connect wallet">
      <h1 className="text-2xl font-semibold">{CONNECT_HEADING}</h1>
      <p className="mt-2 text-sm text-ink-muted">{CONNECT_LINE}</p>
      <button type="button" className={cn(PRIMARY, "mt-6")} onClick={onConnect}>
        Connect wallet
      </button>
    </section>
  );
}

export function SetupChecklist({
  model,
  showContinue,
  onContinue,
}: {
  model: ChecklistModel;
  showContinue?: boolean;
  onContinue?: () => void;
}) {
  return (
    <section className={CARD} aria-label="Setup checklist">
      <h2 className="text-lg font-semibold">{model.title}</h2>
      <ol className="mt-4 space-y-2">
        {model.lines.map((line, index) => (
          <li
            key={line.id}
            aria-disabled={line.greyed}
            className={cn("flex gap-2 text-sm", line.greyed && "text-ink-muted", line.done && "text-emerald-400")}
          >
            <span aria-hidden className="w-4">
              {line.done ? "✓" : `${index + 1}`}
            </span>
            <span>{line.text}</span>
          </li>
        ))}
      </ol>
      {model.notice && (
        <p className="mt-4 text-sm" role="status">
          {model.notice}{" "}
          {model.notEligible && (
            <a href={AGENTS_HREF} className="underline">
              Your agents
            </a>
          )}
        </p>
      )}
      {showContinue && model.nextLabel && onContinue && (
        <button type="button" className={cn(PRIMARY, "mt-5")} onClick={onContinue}>
          {model.nextLabel}
        </button>
      )}
    </section>
  );
}

export function ConnectVenueCard({
  selected,
  onSelect,
  apiKey,
  secret,
  onApiKey,
  onSecret,
  onPaste,
  onConnect,
  busy,
  notice,
}: {
  selected: FlowVenueId | "";
  onSelect: (id: FlowVenueId | "") => void;
  apiKey: string;
  secret: string;
  onApiKey: (value: string) => void;
  onSecret: (value: string) => void;
  onPaste: (field: "key" | "secret") => void;
  onConnect: () => void;
  busy?: boolean;
  notice?: string | null;
}) {
  const venue = FLOW_VENUES.find((item) => item.id === selected);
  const keyed = selected === "kraken" || selected === "robinhood";
  return (
    <section className={CARD} aria-label="Connect a venue">
      <StepHead screen="venue" title="Where should your agent trade?" />
      <div className="mt-4">
        <LockedChoices
          label="Venues"
          value={selected}
          onChange={(id) => onSelect(id as FlowVenueId)}
          onClear={() => onSelect("" as FlowVenueId)}
          options={FLOW_VENUES.map((item) => ({
            id: item.id,
            name: item.label,
            summary: item.detail,
            unavailable: !item.selectable,
            className: item.selectable && item.tone !== "neutral" ? venueTabClass(item.tone) : "",
          }))}
        />
      </div>
      {keyed && (
        <div className="mt-4 grid gap-3">
          <label className="text-sm">
            API key
            <span className="mt-1 flex gap-2">
              <input className={FIELD} value={apiKey} autoComplete="off" onChange={(e) => onApiKey(e.target.value)} />
              <button type="button" className="text-xs underline" onClick={() => onPaste("key")}>
                paste
              </button>
            </span>
          </label>
          <label className="text-sm">
            {selected === "robinhood" ? "Private key" : "Secret"}
            <span className="mt-1 flex gap-2">
              <input className={FIELD} type="password" value={secret} autoComplete="off" onChange={(e) => onSecret(e.target.value)} />
              <button type="button" className="text-xs underline" onClick={() => onPaste("secret")}>
                paste
              </button>
            </span>
          </label>
        </div>
      )}
      {selected === "wallet" && <p className="mt-3 text-sm text-ink-muted">User Wallet stays fully manual. No exchange key is stored.</p>}
      <button type="button" className={cn(PRIMARY, "mt-5")} disabled={!venue?.selectable || busy} onClick={onConnect}>
        {busy ? "Connecting…" : venue ? connectLabel(venue.id) : "Choose a venue"}
      </button>
      {notice && <p className="mt-2 text-sm" role="status">{notice}</p>}
    </section>
  );
}

export function PickStrategyScreen({
  venue,
  eligible,
  strategyId,
  onStrategy,
  onClearStrategy,
  tradingType,
  onType,
  onClearType,
  typeChoices,
  saved,
  onContinue,
  forceStrategiesOpen = false,
  forceTypesOpen = false,
}: {
  venue: string;
  eligible: boolean;
  strategyId: string;
  onStrategy: (id: string) => void;
  onClearStrategy: () => void;
  tradingType: TradingTypeId | "";
  onType: (id: TradingTypeId) => void;
  onClearType: () => void;
  typeChoices: readonly TradingTypeChoice[];
  saved: readonly StrategyChoice[];
  onContinue: () => void;
  forceStrategiesOpen?: boolean;
  forceTypesOpen?: boolean;
}) {
  const [strategiesOpen, setStrategiesOpen] = useState(forceStrategiesOpen);
  const [typesOpen, setTypesOpen] = useState(forceTypesOpen);
  const built = builtinChoices(venue, eligible);
  const mine = [...presetChoices(venue, eligible), ...saved];
  const picked = [...built, ...mine].find((item) => item.id === strategyId);
  const typePicked = typeChoices.find((item) => item.id === tradingType);
  const ready = Boolean(picked && !picked.unavailable && tradingType);
  return (
    <section className={CARD} aria-label="Pick a strategy">
      <StepHead screen="strategy" title="Pick a strategy" />
      <div className="mt-4 grid gap-4">
        <ChoiceDropdown
          label="Strategy"
          placeholder="Choose a strategy"
          valueLabel={picked?.name ?? ""}
          open={strategiesOpen}
          onToggle={() => setStrategiesOpen((open) => !open)}
        >
          <LockedChoices
            label="Strategies"
            options={[
              ...built.map(toLock),
              ...mine.map((item, index) => ({ ...toLock(item), heading: index === 0 ? "My Setups" : "" })),
            ]}
            value={strategyId}
            onChange={onStrategy}
            onClear={onClearStrategy}
          />
        </ChoiceDropdown>
        <ChoiceDropdown
          label="Trading type"
          placeholder="Choose a trading type"
          valueLabel={typePicked?.label ?? ""}
          open={typesOpen}
          onToggle={() => setTypesOpen((open) => !open)}
        >
          <LockedChoices
            label="Trading type"
            options={typeChoices.map((choice) => ({
              id: choice.id,
              name: choice.label,
              unavailable: choice.disabled,
              className: choice.disabled ? "" : venueTabClass(venue),
            }))}
            value={tradingType}
            onChange={(id) => onType(id as TradingTypeId)}
            onClear={onClearType}
          />
        </ChoiceDropdown>
      </div>
      <div className="sticky bottom-0 z-10 -mx-4 mt-5 bg-sunk px-4 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <button type="button" className={cn(ready ? PRIMARY : SECONDARY, "appearance-none")} disabled={!ready} onClick={onContinue}>
          Continue
        </button>
      </div>
    </section>
  );
}

function toLock(choice: StrategyChoice) {
  return {
    id: choice.id,
    name: choice.name,
    summary: choice.summary,
    how: choice.how,
    tag: choice.tag,
    unavailable: choice.unavailable,
  };
}

export function KeySettingsScreen({
  strategy,
  split,
  draft,
  onDraft,
  stake,
  venueLabel,
  tradingType,
  liveUnlocked,
  paperOnly = false,
  onStartPaper,
  onGoLive,
  busy,
  notice,
  extraFront,
}: {
  strategy: FlowStrategy;
  split: SettingsSplit;
  draft: Record<string, DraftValue>;
  onDraft: (key: string, value: DraftValue) => void;
  stake: number | null;
  venueLabel: string;
  tradingType: TradingTypeId | "";
  liveUnlocked: boolean;
  paperOnly?: boolean;
  onStartPaper: () => void;
  onGoLive: () => void;
  busy?: boolean;
  notice?: string | null;
  extraFront?: ReactNode;
}) {
  const [confirm, setConfirm] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const paper = startChoice("paper", liveUnlocked);
  const live = startChoice("live", liveUnlocked);
  return (
    <section className={CARD} aria-label="Key settings">
      <StepHead screen="settings" title={strategy.name} />
      <div className="mt-4 grid gap-3">
        <UsdAmount label="Per Trade Amount in USD" value={String(draft["max_stake_usd"] ?? "")} onChange={(value) => onDraft("max_stake_usd", value)} />
        {strategy.id === "pullback" ? (
          <>
            <SelectField label="Stop" value="under_wick" options={[{ value: "under_wick", label: "Under wick" }]} onChange={() => undefined} />
            <SelectField label="Take profit" value="next_resistance" options={[{ value: "next_resistance", label: "Next resistance" }]} onChange={() => undefined} />
          </>
        ) : (
          <>
            <NumberField label="Stop" value={String(draft["stop_loss_pct"] ?? "")} onChange={(value) => onDraft("stop_loss_pct", value)} />
            <NumberField label="Take profit" value={String(draft["take_profit_pct"] ?? "")} onChange={(value) => onDraft("take_profit_pct", value)} />
          </>
        )}
        {extraFront}
      </div>
      <details className="mt-4 rounded-lg border border-line p-3">
        <summary className="cursor-pointer text-sm">{split.advancedLabel}</summary>
        <div className="mt-3 grid gap-3">
          {split.advanced.map((spec) => (
            <label key={spec.key} className="text-sm">
              {spec.label}
              {spec.kind === "toggle" ? (
                <input
                  className="ml-2 size-4"
                  type="checkbox"
                  checked={draft[spec.key] === true}
                  onChange={(e) => onDraft(spec.key, e.target.checked)}
                />
              ) : spec.kind === "select" ? (
                <select className={FIELD} value={String(draft[spec.key] ?? "")} onChange={(e) => onDraft(spec.key, e.target.value)}>
                  {spec.options?.map((option) => (
                    <option key={String(option.value)} value={String(option.value)}>
                      {option.label}
                    </option>
                  ))}
                </select>
              ) : spec.kind === "multi" ? (
                <span className="mt-1 block text-ink-muted">Defaults stay selected.</span>
              ) : spec.unit === "$" ? (
                <UsdAmount value={String(draft[spec.key] ?? "")} onChange={(value) => onDraft(spec.key, value)} />
              ) : (
                <input className={FIELD} value={String(draft[spec.key] ?? "")} onChange={(e) => onDraft(spec.key, e.target.value)} />
              )}
            </label>
          ))}
        </div>
      </details>
      <button
        type="button"
        className={cn(PRIMARY, "mt-5")}
        disabled={busy}
        onClick={() => {
          if (paper.kind === "paper" && !paper.confirm) onStartPaper();
        }}
      >
        {PAPER_BUTTON}
      </button>
      {!paperOnly && <button
        type="button"
        className={cn(SECONDARY, "mt-2")}
        disabled={busy || live.kind === "blocked"}
        aria-describedby={live.kind === "blocked" ? "live-blocked" : undefined}
        onClick={() => {
          if (live.kind === "live" && live.confirm) {
            setAgreed(false);
            setConfirm(true);
          }
        }}
      >
        {LIVE_BUTTON}
      </button>}
      {!paperOnly && live.kind === "blocked" && (
        <p id="live-blocked" className="mt-2 text-sm text-ink-muted">
          {live.reason}
        </p>
      )}
      {notice && <p className="mt-2 text-sm" role="status">{notice}</p>}
      {confirm && live.kind === "live" && (
        <GoLiveConfirm
          summary={liveSummary(venueLabel, tradingType || "crypto_spot", stake)}
          agreed={agreed}
          onAgree={setAgreed}
          busy={busy}
          onCancel={() => setConfirm(false)}
          onConfirm={() => {
            if (!agreed) return;
            setConfirm(false);
            onGoLive();
          }}
        />
      )}
    </section>
  );
}

export function GoLiveConfirm({
  summary,
  agreed,
  onAgree,
  onCancel,
  onConfirm,
  busy,
}: {
  summary: string;
  agreed: boolean;
  onAgree: (value: boolean) => void;
  onCancel: () => void;
  onConfirm: () => void;
  busy?: boolean | undefined;
}) {
  return (
    <div role="dialog" aria-modal="true" aria-label={LIVE_TITLE} className="mt-4 rounded-xl border-2 border-[#f5c518] p-4">
      <h3 className="text-lg font-semibold">{LIVE_TITLE}</h3>
      <p className="mt-2 text-sm">{summary}</p>
      <label className="mt-3 flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1 size-4" checked={agreed} onChange={(e) => onAgree(e.target.checked)} />
        {EXIT_AGREEMENT}
      </label>
      <button type="button" className={cn(PRIMARY, "mt-4")} disabled={!agreed || busy} onClick={onConfirm}>
        Go live
      </button>
      <button type="button" className={cn(SECONDARY, "mt-2")} onClick={onCancel}>
        Cancel
      </button>
    </div>
  );
}

export function UnavailableTypePrompt({
  choices,
  venue,
  pathSelectable,
  selectedId,
  onSelect,
}: {
  choices: readonly TradingTypeChoice[];
  venue: string;
  pathSelectable: boolean;
  selectedId: string;
  onSelect: (id: TradingTypeId) => void;
}) {
  return (
    <div className="rounded-lg border border-line p-3" role="note">
      <p className="text-sm">{UNAVAILABLE_SETUP_PROMPT}</p>
      <TradingTypeOptions
        label="Available trading type"
        choices={choices}
        venue={venue}
        pathSelectable={pathSelectable}
        selectedId={selectedId}
        onSelect={onSelect}
      />
    </div>
  );
}

const CHIP: Record<StatusChip, string> = {
  Off: "border-line text-ink-muted",
  Paper: "border-[#f5c518] text-[#f5c518]",
  Live: "border-emerald-500 text-emerald-400",
  Paused: "border-amber-500 text-amber-400",
};

export function StrategyRow({
  name,
  chip,
  summary,
  line,
  onMain,
  onEdit,
  onCopy,
  onTurnOff,
  rawRules,
  edit,
}: {
  name: string;
  chip: StatusChip;
  summary: string;
  line: string;
  onMain: () => void;
  onEdit: () => void;
  onCopy: () => void;
  onTurnOff: () => void;
  rawRules?: ReactNode;
  edit?: ReactNode;
}) {
  const action = rowButton(chip);
  return (
    <article className={cn(CARD, "p-3")} aria-label={name}>
      <div className="flex items-start justify-between gap-2">
        <h3 className="font-semibold">{name}</h3>
        <span className={cn("rounded-full border px-2 py-0.5 text-xs", CHIP[chip])}>{chip}</span>
      </div>
      <p className="mt-1 text-sm text-ink-muted">{summary}</p>
      <p className="mt-1 text-sm">{line}</p>
      <div className="mt-3 flex items-center gap-2">
        <button type="button" className={cn(SECONDARY, "flex-1")} onClick={onMain}>
          {action}
        </button>
        <details className="relative">
          <summary className="cursor-pointer list-none rounded-lg border border-line px-3 py-2 text-lg leading-none" aria-label={`More for ${name}`}>
            ⋯
          </summary>
          <div className="mt-2 grid gap-1 text-sm">
            <button type="button" className="text-left underline" onClick={onEdit}>
              Edit
            </button>
            <button type="button" className="text-left underline" onClick={onCopy}>
              Copy
            </button>
            <button type="button" className="text-left underline" onClick={onTurnOff}>
              Turn off
            </button>
            <details>
              <summary className="cursor-pointer underline">Show raw rules</summary>
              {rawRules}
            </details>
          </div>
        </details>
      </div>
      {edit}
    </article>
  );
}

export function StrategyHome({
  children,
  onNew,
}: {
  children: ReactNode;
  onNew: () => void;
}) {
  return (
    <section aria-label="Your strategies">
      <h2 className="text-lg font-semibold">Your strategies</h2>
      <div className="mt-3 grid gap-3">{children}</div>
      <button type="button" className={cn(SECONDARY, "mt-3")} onClick={onNew}>
        + New strategy
      </button>
    </section>
  );
}

export function StatusPill({
  label,
  onPauseAll,
  onStopAll,
  onResume,
  busy,
}: {
  label: "Running" | "Paused" | "Stopped";
  onPauseAll: () => void;
  onStopAll: () => void;
  onResume: () => void;
  busy?: boolean;
}) {
  return (
    <details className="relative">
      <summary
        className={cn(
          "cursor-pointer list-none rounded-full border px-3 py-1 text-xs",
          label === "Running" && "border-emerald-500 text-emerald-400",
          label === "Paused" && "border-amber-500 text-amber-400",
          label === "Stopped" && "border-red-500 text-red-400",
        )}
      >
        {label} ▾
      </summary>
      <div className="absolute right-0 z-20 mt-1 grid w-36 gap-1 rounded-lg border border-line bg-paper p-2">
        {label !== "Paused" && (
          <button type="button" className="text-left text-sm" disabled={busy} onClick={onPauseAll}>
            Pause all
          </button>
        )}
        <button type="button" className="text-left text-sm" disabled={busy} onClick={onStopAll}>
          Stop all
        </button>
        {label !== "Running" && (
          <button type="button" className="text-left text-sm" disabled={busy} onClick={onResume}>
            Resume
          </button>
        )}
      </div>
    </details>
  );
}

export function TradeModeSwitch({
  automatic,
  notices,
  busy,
  onManual,
  onAutomatic,
  onNotices,
}: {
  automatic: boolean;
  notices: boolean;
  busy?: boolean;
  onManual: () => void;
  onAutomatic: () => void;
  onNotices: (on: boolean) => void;
}) {
  return (
    <section className="mt-6 border-t-2 border-line pt-4" aria-label="Trading mode">
      <h2 className="text-xl">Trading mode</h2>
      <p className="mt-2 max-w-xl text-sm text-ink-muted">
        Manual waits for you on each trade. Automatic is switched on only by Go live. This switch keeps that behaviour.
      </p>
      <div role="radiogroup" aria-label="Trade mode" className="mt-3 flex">
        <button type="button" role="radio" aria-checked={!automatic} disabled={busy} onClick={onManual} className={cn("min-h-11 border-2 border-line px-3", !automatic && "bg-lime")}>
          Manual
        </button>
        <button type="button" role="radio" aria-checked={automatic} disabled={busy} onClick={onAutomatic} className={cn("min-h-11 border-2 border-l-0 border-line px-3", automatic && "bg-[#3ddc84]")}>
          Automatic
        </button>
      </div>
      {automatic && (
        <label className="mt-3 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={notices} disabled={busy} onChange={(e) => onNotices(e.target.checked)} />
          email me each trade
        </label>
      )}
    </section>
  );
}

function StepHead({ screen, title }: { screen: "venue" | "strategy" | "settings"; title: string }) {
  const mark = stepMark(screen);
  return (
    <div className="flex w-full min-w-0 items-baseline justify-between gap-2">
      <h2 className="min-w-0 text-lg font-semibold">{title}</h2>
      {mark && <span className="shrink-0 whitespace-nowrap text-xs text-ink-muted">{mark}</span>}
    </div>
  );
}

function NumberField({ label, value, onChange, prefix }: { label: string; value: string; onChange: (value: string) => void; prefix?: string }) {
  return (
    <label className="text-sm">
      {label}
      <span className="mt-1 flex items-center gap-2">
        {prefix && <span>{prefix}</span>}
        <input aria-label={label} className={FIELD} inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} />
      </span>
    </label>
  );
}

function SelectField({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <label className="text-sm">
      {label}
      <select aria-label={label} className={FIELD} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
