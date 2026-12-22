import { EFFORT_LEVELS, type ModelOptions } from "@/lib/models/model-options";
import type { ChatSettings } from "@/types/chat";

/**
 * Model presets (docs/product/web.md#model-presets): a model saved under a name of its own, with instructions, options,
 * knowledge bases and the Think and Search switches, picked in the model picker like a model. They live in the chat
 * settings, so they sync with them. While one is picked, its options are that model's options for the chat's replies
 * (`withPreset`), so every request path that reads `modelOptions` follows it.
 */
export interface ModelPreset {
  id: string;
  name: string;
  /** The model it answers with. */
  model: string;
  /** Added to the system prompt, after the model's own instructions. */
  instructions?: string;
  temperature?: number;
  maxTokens?: number;
  /** low | medium | high | xhigh | max (reasoning models; others ignore it). */
  reasoningEffort?: string;
  /** Knowledge bases searched in every chat while the preset is picked, by id. */
  knowledge?: string[];
  /** The composer's Think and Search switches, set when the preset is picked (unset leaves them as they are). */
  think?: boolean;
  webSearch?: boolean;
}

export const MAX_PRESETS = 50;
export const MAX_PRESET_NAME = 40;
export const MAX_PRESET_INSTRUCTIONS = 8000;

/** Keeps only valid presets (settings saved by an older copy, edited by hand or imported). */
export function cleanPresets(input: unknown): ModelPreset[] {
  if (!Array.isArray(input)) return [];
  const out: ModelPreset[] = [];
  const seen = new Set<string>();
  for (const raw of input) {
    if (out.length >= MAX_PRESETS) break;
    if (!raw || typeof raw !== "object") continue;
    const o = raw as Record<string, unknown>;
    const id = typeof o.id === "string" && /^[\w-]{1,64}$/.test(o.id) ? o.id : null;
    const name = typeof o.name === "string" ? o.name.trim().slice(0, MAX_PRESET_NAME) : "";
    const model = typeof o.model === "string" && o.model.length <= 300 ? o.model : "";
    if (!id || seen.has(id) || !name || !model) continue;
    seen.add(id);
    const num = (v: unknown, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined);
    const preset: ModelPreset = {
      id,
      name,
      model,
      instructions: typeof o.instructions === "string" && o.instructions.trim() ? o.instructions.slice(0, MAX_PRESET_INSTRUCTIONS) : undefined,
      temperature: num(o.temperature, 0, 2),
      maxTokens: num(o.maxTokens, 16, 128_000),
      reasoningEffort: (EFFORT_LEVELS as readonly string[]).includes(o.reasoningEffort as string) ? (o.reasoningEffort as string) : undefined,
      knowledge: Array.isArray(o.knowledge) ? [...new Set(o.knowledge.filter((k): k is string => typeof k === "string" && k.length <= 64))].slice(0, 50) : undefined,
      think: typeof o.think === "boolean" ? o.think : undefined,
      webSearch: typeof o.webSearch === "boolean" ? o.webSearch : undefined,
    };
    out.push(Object.fromEntries(Object.entries(preset).filter(([, v]) => v !== undefined && !(Array.isArray(v) && !v.length))) as unknown as ModelPreset);
  }
  return out;
}

/** The settings with this preset in them: changed in its place, or added at the end. */
export function savePreset(settings: ChatSettings, preset: ModelPreset): ChatSettings {
  const all = settings.presets ?? [];
  return { ...settings, presets: cleanPresets(all.some((p) => p.id === preset.id) ? all.map((p) => (p.id === preset.id ? preset : p)) : [...all, preset]) };
}

/** Without it; a chat that had it picked keeps its model. */
export const removePreset = (settings: ChatSettings, id: string): ChatSettings => ({
  ...settings,
  presets: settings.presets?.filter((p) => p.id !== id),
  ...(settings.preset === id ? { preset: undefined } : {}),
});

/** The picked preset, while the chat's model is still its model (picking another model leaves it). */
export function activePreset(settings: Pick<ChatSettings, "presets" | "preset" | "model">): ModelPreset | undefined {
  const preset = settings.presets?.find((p) => p.id === settings.preset);
  return preset && preset.model === settings.model ? preset : undefined;
}

/** The settings a reply is sent with: the picked preset's options over its model's own, its instructions after theirs. */
export function withPreset(settings: ChatSettings): ChatSettings {
  const preset = activePreset(settings);
  if (!preset) return settings;
  const own: ModelOptions = settings.modelOptions[preset.model] ?? {};
  const systemPrompt = [own.systemPrompt?.trim(), preset.instructions?.trim()].filter(Boolean).join("\n\n");
  const options: ModelOptions = {
    ...own,
    ...(preset.temperature !== undefined ? { temperature: preset.temperature } : {}),
    ...(preset.maxTokens !== undefined ? { maxTokens: preset.maxTokens } : {}),
    ...(preset.reasoningEffort ? { reasoningEffort: preset.reasoningEffort } : {}),
    ...(systemPrompt ? { systemPrompt } : {}),
  };
  return { ...settings, modelOptions: { ...settings.modelOptions, [preset.model]: options } };
}

/** Picking a preset: its model, and its Think and Search switches where it sets them. */
export function pickPreset(settings: ChatSettings, preset: ModelPreset): ChatSettings {
  return {
    ...settings,
    model: preset.model,
    preset: preset.id,
    ...(preset.think !== undefined ? { think: preset.think } : {}),
    ...(preset.webSearch !== undefined ? { webSearch: preset.webSearch } : {}),
  };
}

/** What one reply is sent with. `onlyThisModel`: the user asked this model for it, so nothing may switch the chat to another. */
export type ReplySettings = ChatSettings & { onlyThisModel?: boolean };

/**
 * The settings for one reply: the chat's (`withPreset`), or with `model`, that model as if it had been picked for this
 * reply alone (docs/product/web.md#try-with-another-model). The chat's own settings stay as they are.
 */
export const replyWith = (settings: ChatSettings, model?: string): ReplySettings =>
  model ? { ...withPreset(pickModel(settings, model)), onlyThisModel: true } : withPreset(settings);

/** Picking a plain model leaves any preset. */
export const pickModel = (settings: ChatSettings, model: string): ChatSettings => ({ ...settings, model, preset: undefined });
