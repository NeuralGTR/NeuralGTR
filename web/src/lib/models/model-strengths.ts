import type { ModelInfo } from "@/lib/chat/api-client";
import { modelName } from "@/lib/models/providers";
import { translator } from "@/lib/i18n/core";

/**
 * What each model is best at, for the model picker (docs/product/web.md#best-for): chat, coding or
 * vision. Scores are 0-10 relative ranks drawn from the makers' published benchmarks (coding:
 * SWE-bench Pro/Verified, Terminal-Bench, LiveCodeBench; vision: OSWorld, AndroidWorld, screen
 * reading; chat: knowledge and instruction following, plus how well it handles this app's features).
 * Only models listed here are ranked; a model we don't know gets no "Best for" badge, never a guess.
 * The badge is worked out from the models on offer right now, so it moves as models come and go.
 */
export type Strength = "chat" | "coding" | "vision";

export const STRENGTHS: { id: Strength; label: string }[] = [
  { id: "chat", label: "Chat" },
  { id: "coding", label: "Coding" },
  { id: "vision", label: "Vision" },
];

interface Known {
  name: RegExp;
  /** How the picker names it (an alias the user set still wins), who made it, and its `modelBlurb` (one line on what it is good at). */
  title: string;
  maker: string;
  blurb: string;
  chat: number;
  coding: number;
  vision: number;
  /** A mixture of experts: few parameters per token, so it writes fast. */
  fast?: boolean;
  /**
   * The reasoning effort levels its chat template takes (`reasoning_effort`), exactly as the template
   * names them: llama-server rejects any other level with a 400. None: the model has no effort setting.
   */
  efforts?: readonly string[];
}

// Newest and biggest first within a family, so a longer id matches its own row.
const KNOWN: Known[] = [
  // Ahead of Qwen3.8 27B on its card's chart: DeepSWE 61.8 vs 42.2, Terminal Bench 4.1 21.2 vs 5.6, NL2Repo 51.7 vs
  // 42.3, VideoIndex 52.9 vs 51.9; Chartography level (27.8), GPQA 86.9 vs 89.2. No OSWorld number, so 3.8 keeps vision.
  // Effort applies only while thinking is on; high is the template's default ("off" is thinking off).
  { name: /qwen4-35b-a3b/i, title: "Qwen4 35B", maker: "Qwen", blurb: "qwen4", chat: 10, coding: 10, vision: 9, fast: true, efforts: ["low", "high", "xhigh"] },
  // OSWorld-Verified 84.3, AndroidWorld 81.9, SWE-bench Pro 61.7, LiveCodeBench v6 90.3 (model card).
  // Effort applies only while thinking is on; xhigh is the template's default.
  { name: /qwen3\.8-27b/i, title: "Qwen3.8 27B", maker: "Qwen", blurb: "qwen38", chat: 8, coding: 9, vision: 10, efforts: ["low", "medium", "xhigh"] },
  // SWE-bench Verified 73.4, Pro 49.5; MMLU-Pro 85.2 (model card).
  { name: /qwen3\.6-35b-a3b/i, title: "Qwen3.6 35B", maker: "Qwen", blurb: "qwen36", chat: 9, coding: 8, vision: 7, fast: true },
  { name: /qwen3\.5-35b-a3b/i, title: "Qwen3.5 35B", maker: "Qwen", blurb: "qwen35", chat: 8, coding: 7, vision: 6, fast: true },
  // Tuned on this app's features (charts, quizzes, citations, tools); a 9B base.
  { name: /^gtr-1-9b-ft/i, title: "GTR-1 9B", maker: "NeuralGTR", blurb: "gtr9b", chat: 8, coding: 5, vision: 5 },
  { name: /qwen3\.5-9b/i, title: "Qwen3.5 9B", maker: "Qwen", blurb: "qwen35small", chat: 6, coding: 5, vision: 5 },
  // SWE-bench Verified 17.4 but MMLU-Pro 82.6, LiveCodeBench 77.1 (Qwen3.6 card's comparison).
  { name: /gemma-4-26b-a4b/i, title: "Gemma 4 26B", maker: "Google", blurb: "gemma26", chat: 8, coding: 5, vision: 7, fast: true },
  { name: /gemma-4-31b/i, title: "Gemma 4 31B", maker: "Google", blurb: "gemma31", chat: 8, coding: 6, vision: 8 },
  { name: /mistral-small-3\.2/i, title: "Mistral Small 3.2", maker: "Mistral", blurb: "mistralSmall", chat: 7, coding: 5, vision: 6 },
  { name: /gpt-oss-20b/i, title: "gpt-oss 20B", maker: "OpenAI", blurb: "gptOss", chat: 6, coding: 6, vision: 0, fast: true, efforts: ["low", "medium", "high"] },
];

/**
 * What may sit around a known model's name and still be that model: an owner ("unsloth/"), and after the name the maker's
 * own variants and file formats ("-Instruct-2507", "-it", "-UD-Q4_K_XL", "-GGUF"). Anything else is someone's fine-tune or
 * merge ("Qwen3.5-9B-Abliterated", "...-Heretic"): it behaves differently, so it isn't given the base model's name, maker
 * or ranks. Telling a fine-tune it is the stock model brings back the stock model's habits.
 */
const VARIANT = /^(instruct|it|chat|thinking|gguf|mlx|awq|gptq|qat|imatrix|i1|ud|mtp|\d+|[if]\d+|bf16|(mx)?fp\d+|i?q\d\w*|[kmsl]|xs|xxs|xl)$/i;

function known(m: Pick<ModelInfo, "id">): Known | undefined {
  const name = modelName(m.id);
  for (const k of KNOWN) {
    const hit = k.name.exec(name);
    if (!hit) continue;
    const before = name.slice(0, hit.index);
    const after = name.slice(hit.index + hit[0].length).split(/[-_.\s]+/).filter(Boolean);
    return (before === "" || before.endsWith("/")) && after.every((p) => VARIANT.test(p)) ? k : undefined;
  }
  return undefined;
}

/** 0 when we don't know the model, or for vision when this server can't read images with it. */
export function strengthScore(m: ModelInfo, s: Strength): number {
  const k = known(m);
  if (!k || m.research) return 0;
  if (s === "vision" && !m.vision) return 0;
  return k[s];
}

export const isFast = (m: ModelInfo) => !!known(m)?.fast;

/** The reasoning effort levels a model's template takes; empty when it has none or we don't know the model. */
export const effortLevels = (m: ModelInfo): readonly string[] => known(m)?.efforts ?? [];

/** The picker's name, maker and one-line description of a model we know (none for others). */
export function modelCard(m: ModelInfo): { title: string; maker: string; blurb: string } | undefined {
  const t = translator("chat");
  const k = known(m);
  return k && { title: k.title, maker: k.maker, blurb: t("modelBlurb", { model: k.blurb }) };
}

/**
 * The one name every surface shows for a model (the web and desktop app's picker, chat header, schedules and Code, the
 * browser extension, ngtr): the alias the user gave it, else our name for a model we know ("Qwen4 35B"), else its id
 * without the provider prefix. Don't build a model's name any other way, or the same model reads differently per app.
 */
export function modelTitle(m: Pick<ModelInfo, "id">, alias?: string): string {
  return alias?.trim() || known(m)?.title || modelName(m.id);
}

/**
 * Who made a model, read from its name, for the picker's logo when we don't know the model itself: a GGUF on this
 * computer ("Qwen3-4B-Instruct-2507-Q4_K_M") or a provider's model id ("meta-llama/llama-3.3-70b"). Undefined when the
 * name doesn't say.
 */
const MAKERS: [RegExp, string][] = [
  // Fine-tunes and distills name their base too ("DeepSeek-R1-Distill-Qwen", "Hermes-3-Llama"): the maker comes first.
  [/deepseek/i, "DeepSeek"],
  [/hermes|nous/i, "Nous"],
  [/qwen|qwq/i, "Qwen"],
  [/gemma|gemini/i, "Google"],
  [/mistral|ministral|mixtral|devstral|magistral|codestral|pixtral/i, "Mistral"],
  [/gpt-oss|\bgpt-|\bo[134]-/i, "OpenAI"],
  [/llama/i, "Meta"],
  [/\bphi-?\d/i, "Microsoft"],
  [/smollm/i, "Hugging Face"],
  [/\bglm/i, "Z.ai"],
  [/kimi/i, "Moonshot"],
  [/granite/i, "IBM"],
];
export const MAKER_NAMES: readonly string[] = [...new Set(MAKERS.map(([, name]) => name))];
export function makerFromName(name: string): string | undefined {
  return MAKERS.find(([re]) => re.test(name))?.[1];
}

/** For each strength, the model on offer that ranks highest (ties go to the one listed first). */
export function bestFor(models: ModelInfo[]): Map<string, Strength[]> {
  const out = new Map<string, Strength[]>();
  for (const { id: s } of STRENGTHS) {
    let top: ModelInfo | undefined;
    for (const m of models) if (strengthScore(m, s) > (top ? strengthScore(top, s) : 0)) top = m;
    if (top) out.set(top.id, [...(out.get(top.id) ?? []), s]);
  }
  return out;
}

/** The models that are ranked for a strength, best first. */
export function rankedFor(models: ModelInfo[], s: Strength): ModelInfo[] {
  return models.filter((m) => strengthScore(m, s) > 0).sort((a, b) => strengthScore(b, s) - strengthScore(a, s));
}

/** The strengths at least one model on offer is ranked for (the picker's filter shows only these). */
export const rankedStrengths = (models: ModelInfo[]) => STRENGTHS.filter((s) => models.some((m) => strengthScore(m, s.id) > 0));
