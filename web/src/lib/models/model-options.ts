import type { ModelInfo } from "@/lib/chat/api-client";
import { effortLevels } from "@/lib/models/model-strengths";
import { externalModelId, isExternalModel, parseExternalId } from "@/lib/models/providers";

/**
 * Per-model options (Settings → Models → a model's options): each model can have
 * its own temperature, reply length, reasoning effort, instructions and, for external models, raw
 * request fields merged into the provider's request. Unset fields fall back to the chat settings.
 */
export interface ModelOptions {
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  /** low | medium | high | xhigh | max (reasoning models; others ignore it). */
  reasoningEffort?: string;
  /** Added to the system prompt when this model answers. */
  systemPrompt?: string;
  /** Raw JSON object of extra request fields, external models only. */
  extra?: string;
  /** A short name shown in the picker instead of the model id. */
  alias?: string;
}

export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;

/**
 * The effort levels Settings offers for a model: a provider's whole list for the user's own models (the
 * provider maps or ignores them), and for ours only the levels that model's template takes (none for most).
 */
export function effortChoices(model: string): readonly string[] {
  return isExternalModel(model) ? EFFORT_LEVELS : effortLevels({ id: model });
}

/** Parses the raw JSON field; null when it is empty, an error message when it isn't an object. */
export function parseExtra(text: string | undefined): Record<string, unknown> | null | string {
  if (!text?.trim()) return null;
  try {
    const v = JSON.parse(text) as unknown;
    if (!v || typeof v !== "object" || Array.isArray(v)) return "Write a JSON object, like {\"seed\": 7}.";
    return v as Record<string, unknown>;
  } catch (e) {
    return `That isn't valid JSON: ${e instanceof Error ? e.message : String(e)}`;
  }
}

/** Keeps only valid fields (for loading settings saved by an older or edited copy). */
export function cleanOptions(input: unknown): Record<string, ModelOptions> {
  const out: Record<string, ModelOptions> = {};
  if (!input || typeof input !== "object") return out;
  for (const [id, raw] of Object.entries(input as Record<string, unknown>).slice(0, 200)) {
    if (!raw || typeof raw !== "object") continue;
    const o = raw as Record<string, unknown>;
    const num = (v: unknown, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined);
    const str = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.slice(0, max) : undefined);
    const opts: ModelOptions = {
      temperature: num(o.temperature, 0, 2),
      topP: num(o.topP, 0, 1),
      maxTokens: num(o.maxTokens, 16, 128_000),
      reasoningEffort: (EFFORT_LEVELS as readonly string[]).includes(o.reasoningEffort as string) ? (o.reasoningEffort as string) : undefined,
      systemPrompt: str(o.systemPrompt, 8000),
      extra: str(o.extra, 8000),
      alias: str(o.alias, 40),
    };
    const set = Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined)) as ModelOptions;
    if (Object.keys(set).length) out[id] = set;
  }
  return out;
}

/** The request fields a model's options add to a chat request. */
export function requestFields(model: string, opts: ModelOptions | undefined): Record<string, unknown> {
  if (!opts) return {};
  const out: Record<string, unknown> = {};
  if (opts.temperature !== undefined) out.temperature = opts.temperature;
  if (opts.topP !== undefined) out.top_p = opts.topP;
  if (opts.reasoningEffort) out.reasoning_effort = opts.reasoningEffort;
  if (isExternalModel(model)) {
    const extra = parseExtra(opts.extra);
    if (extra && typeof extra === "object") out.provider_options = extra;
  }
  return out;
}

/** The model that runs titles, memory and summaries: the helper model when one is set and still listed. */
export function helperModel(chatModel: string, helper: string, available: string[]): string {
  return helper && available.includes(helper) ? helper : chatModel;
}

/** At most this many hand-typed model ids are kept. */
export const MAX_CUSTOM_MODELS = 50;

/** Saved hand-typed ids, cleaned: external ids only, no duplicates, capped. */
export function cleanCustomModels(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const ids = raw.filter((v): v is string => typeof v === "string" && v.length <= 300 && parseExternalId(v) !== null);
  return [...new Set(ids)].slice(-MAX_CUSTOM_MODELS);
}

/** The id for a model typed by hand for a connection; null when the text can't be a model id. */
export function customModelId(connectionId: string, typed: string): string | null {
  const model = typed.trim();
  if (!model || model.length > 200 || /[\s\u0000-\u001f]/.test(model)) return null;
  return externalModelId(connectionId, model);
}

/**
 * The server's model list plus the models typed by hand, for connections the list shows
 * (a typed model of a connection that is gone stays saved but isn't offered).
 */
export function withCustomModels(list: ModelInfo[], custom: string[]): ModelInfo[] {
  if (!custom.length) return list;
  const known = new Set(list.map((m) => m.id));
  const providers = new Map(list.filter((m) => m.provider).map((m) => [m.provider!.id, m.provider!]));
  const extra: ModelInfo[] = [];
  for (const id of custom) {
    const provider = providers.get(parseExternalId(id)?.connectionId ?? "");
    if (provider && !known.has(id)) {
      known.add(id);
      extra.push({ id, provider, vision: provider.kind === "anthropic" });
    }
  }
  return extra.length ? [...list, ...extra] : list;
}
