/**
 * Your own local model (docs/product/local-models.md#your-own-models): a model on this computer under a name of its own,
 * with instructions, default settings and optionally an adapter (a LoRA in GGUF). What the page, the desktop app and
 * `ngtr models create` share: the shape and its limits. Pure.
 */

export interface CustomOptions {
  temperature?: number;
  topP?: number;
  topK?: number;
  minP?: number;
  repeatPenalty?: number;
  maxTokens?: number;
}

/** Each setting's limits and the step its field moves by. */
export const CUSTOM_OPTIONS: Record<keyof CustomOptions, { min: number; max: number; step: number }> = {
  temperature: { min: 0, max: 2, step: 0.1 },
  topP: { min: 0, max: 1, step: 0.05 },
  topK: { min: 0, max: 1000, step: 1 },
  minP: { min: 0, max: 1, step: 0.01 },
  repeatPenalty: { min: 0.5, max: 2, step: 0.05 },
  maxTokens: { min: 1, max: 1_000_000, step: 1 },
};
export const OPTION_NAMES = Object.keys(CUSTOM_OPTIONS) as (keyof CustomOptions)[];

export const MAX_CUSTOM_NAME = 60;
export const MAX_CUSTOM_SYSTEM = 32_000;
/** How strongly an adapter changes its base: 1 is as it was trained. */
export const ADAPTER_SCALE = { min: 0, max: 2, step: 0.1 };

/** An adapter as the page sees it: its file's name and size, never where it is. `token` names one just picked, not saved yet. */
export interface AdapterInfo {
  name: string;
  size: number;
  token?: string;
}

/** What a saved custom model tells the page. */
export interface CustomInfo {
  base: string;
  baseName: string;
  system: string;
  options: CustomOptions;
  adapter: AdapterInfo | null;
  scale: number;
}

/** The editor's fields, filled from a model or from a file somebody shared. */
export interface CustomDraft {
  name: string;
  /** The base's id here, or null when a shared model's base isn't on this computer. */
  base: string | null;
  /** The base a shared model was made on, to get it from. */
  wants: { name: string; repo: string | null; quant: string | null } | null;
  system: string;
  options: CustomOptions;
  adapter: AdapterInfo | null;
  scale: number;
}

/** The settings inside their limits; anything else in `input` is an error, so a typo isn't silently ignored. */
export function cleanOptions(input: unknown): CustomOptions | null {
  if (input === undefined) return {};
  if (typeof input !== "object" || input === null || Array.isArray(input)) return null;
  const out: CustomOptions = {};
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null) continue;
    const limit = Object.hasOwn(CUSTOM_OPTIONS, key) ? CUSTOM_OPTIONS[key as keyof CustomOptions] : null;
    if (!limit || typeof value !== "number" || !(value >= limit.min && value <= limit.max)) return null;
    if (limit.step === 1 && !Number.isInteger(value)) return null;
    out[key as keyof CustomOptions] = value;
  }
  return out;
}

/** What makes a custom model, checked: a name, instructions, settings and the adapter's strength. Null when something is off. */
export function cleanCustom(input: { name?: unknown; system?: unknown; options?: unknown; scale?: unknown }): { name: string; system: string; options: CustomOptions; scale: number } | null {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const system = input.system === undefined ? "" : input.system;
  const options = cleanOptions(input.options);
  const scale = input.scale === undefined ? 1 : input.scale;
  if (!name || name.length > MAX_CUSTOM_NAME || typeof system !== "string" || system.length > MAX_CUSTOM_SYSTEM || !options) return null;
  if (typeof scale !== "number" || !(scale >= ADAPTER_SCALE.min && scale <= ADAPTER_SCALE.max)) return null;
  return { name, system: system.trim(), options, scale };
}
