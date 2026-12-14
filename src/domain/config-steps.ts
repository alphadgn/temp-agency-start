import type { LiveProviderChoice } from "@/domain/live-sections";

/**
 * The one-dropdown-at-a-time flow of Trading Configuration. Pure.
 *
 * It only decides what is shown: a step never saves, activates or loosens a
 * check. Everything stays staged until Save configuration.
 */
export const CONFIG_STEP_COUNT = 6;
export const STEP_ENVIRONMENT = 0;
export const STEP_ASSET = 1;
export const STEP_PROVIDER = 2;
export const STEP_EXECUTION = 3;
export const STEP_RISK = 4;
export const STEP_AUTHORIZATION = 5;

export type ConfigAssetId = "stocks" | "crypto" | "futures" | "forex" | "bonds" | "etfs";

export interface ConfigAssetClass {
  readonly id: ConfigAssetId;
  readonly label: string;
  /** Providers that can be chosen for this class. Empty = nothing to choose yet. */
  readonly providers: readonly LiveProviderChoice[];
}

export const CONFIG_ASSET_CLASSES: readonly ConfigAssetClass[] = [
  { id: "stocks", label: "Stocks", providers: ["robinhood_mcp"] },
  { id: "crypto", label: "Crypto", providers: ["robinhood_mcp", "kraken"] },
  { id: "futures", label: "Futures", providers: [] },
  { id: "forex", label: "Forex", providers: [] },
  { id: "bonds", label: "Bonds", providers: [] },
  { id: "etfs", label: "ETFs", providers: ["robinhood_mcp"] },
];

const ALL_PROVIDERS: readonly LiveProviderChoice[] = ["robinhood_mcp", "kraken"];

export function configAssetById(id: ConfigAssetId | null): ConfigAssetClass | null {
  return CONFIG_ASSET_CLASSES.find((c) => c.id === id) ?? null;
}

/** Providers offered in the provider step. No class picked (deep link to a connection) = all of them. */
export function offeredProviders(id: ConfigAssetId | null): readonly LiveProviderChoice[] {
  return configAssetById(id)?.providers ?? ALL_PROVIDERS;
}

export interface StepFlow {
  /** How many steps are completed, in order (0 to CONFIG_STEP_COUNT). */
  readonly done: number;
  /** The step whose dropdown is open, or null. */
  readonly open: number | null;
}

/** The page opens with only the first dropdown. */
export function initialFlow(): StepFlow {
  return { done: 0, open: STEP_ENVIRONMENT };
}

/** A step is on the page once every step before it is completed. */
export function stepVisible(flow: StepFlow, index: number): boolean {
  return index >= 0 && index < CONFIG_STEP_COUNT && index <= flow.done;
}

/** Finishing the current step opens the next one; re-finishing an earlier step just closes it. */
export function completeStep(flow: StepFlow, index: number): StepFlow {
  if (index > flow.done || index < 0) return flow;
  if (index < flow.done) return { done: flow.done, open: null };
  const done = index + 1;
  return { done, open: done < CONFIG_STEP_COUNT ? done : null };
}

export function toggleStep(flow: StepFlow, index: number): StepFlow {
  if (!stepVisible(flow, index)) return flow;
  return { done: flow.done, open: flow.open === index ? null : index };
}

/**
 * Picking an asset class. A class nobody trades stops the flow there. A class
 * that does not offer the staged provider sends the holder back to pick one.
 */
export function pickAsset(flow: StepFlow, id: ConfigAssetId, provider: LiveProviderChoice): StepFlow {
  if (flow.done < STEP_ASSET) return flow;
  const providers = offeredProviders(id);
  if (providers.length === 0) return { done: STEP_ASSET, open: STEP_ASSET };
  if (!providers.includes(provider)) return { done: STEP_PROVIDER, open: STEP_PROVIDER };
  return completeStep({ done: Math.max(flow.done, STEP_ASSET), open: flow.open }, STEP_ASSET);
}

/** Old links to a provider connection (#robinhood, #kraken, #kraken-pairs) open the provider step. */
export function hashProvider(hash: string): "robinhood" | "kraken" | null {
  if (hash.startsWith("robinhood")) return "robinhood";
  if (hash.startsWith("kraken")) return "kraken";
  return null;
}

export function openProviderStep(flow: StepFlow): StepFlow {
  return { done: Math.max(flow.done, STEP_PROVIDER), open: STEP_PROVIDER };
}

/** Activation and Save configuration appear only after the last step. */
export function showFinal(flow: StepFlow): boolean {
  return flow.done >= CONFIG_STEP_COUNT;
}

/** Paper hides the 12 checks. They stay while live is on, so Stop Live is always reachable. */
export function showActivation(environment: "paper" | "live", liveEnabled: boolean): boolean {
  return environment === "live" || liveEnabled;
}
