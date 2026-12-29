import type { ProviderKind } from "@/lib/models/providers";

import { APP_PATHS, MAKER_PATHS, PATHS } from "./provider-logos";

/** A brand's tile colour and the mark's colour on it (the makers' own colours, as in LobeHub Icons' avatars). */
export type Brand = { bg: string; fg: string };
export const WHITE = "#ffffff";
export const PROVIDER_BRANDS: Record<ProviderKind, Brand | undefined> = {
  openai: { bg: "#0d0d0d", fg: WHITE },
  anthropic: { bg: "#d97757", fg: WHITE },
  deepseek: { bg: "#4d6bfe", fg: WHITE },
  gemini: { bg: "#1c7dff", fg: WHITE },
  xai: { bg: "#0d0d0d", fg: WHITE },
  mistral: { bg: "#fa520f", fg: WHITE },
  groq: { bg: "#f55036", fg: WHITE },
  cerebras: { bg: "#f05a28", fg: WHITE },
  together: { bg: "#0f6fff", fg: WHITE },
  fireworks: { bg: "#5019c5", fg: WHITE },
  openrouter: { bg: "#6566f1", fg: WHITE },
  huggingface: { bg: "#ffd21e", fg: "#0d0d0d" },
  nvidia: { bg: "#76b900", fg: WHITE },
  deepinfra: undefined,
  moonshot: { bg: "#16191e", fg: WHITE },
  qwen: { bg: "#615ced", fg: WHITE },
  zai: { bg: "#1f63ec", fg: WHITE },
  minimax: undefined,
  cohere: { bg: "#39594d", fg: WHITE },
  sambanova: undefined,
  nebius: undefined,
  hyperbolic: undefined,
  novita: undefined,
  featherless: undefined,
  chutes: undefined,
  siliconflow: undefined,
  venice: undefined,
  upstage: undefined,
  ai21: undefined,
  scaleway: undefined,
  meta: { bg: "#0866ff", fg: WHITE },
  vercel: { bg: "#0d0d0d", fg: WHITE },
  azure: { bg: "#0078d4", fg: WHITE },
  bedrock: { bg: "#232f3e", fg: WHITE },
  litellm: undefined,
  vllm: undefined,
  llamacpp: undefined,
  jan: undefined,
  custom: undefined,
  ollama: { bg: "#0d0d0d", fg: WHITE },
  lmstudio: { bg: "#f97316", fg: WHITE },
};

export const MAKER_BRANDS: Record<string, Brand | undefined> = {
  Qwen: { bg: "#615ced", fg: WHITE },
  Google: { bg: "#3186ff", fg: WHITE },
  Mistral: PROVIDER_BRANDS.mistral,
  OpenAI: PROVIDER_BRANDS.openai,
  DeepSeek: PROVIDER_BRANDS.deepseek,
  Meta: { bg: "#0866ff", fg: WHITE },
  Microsoft: { bg: "#00a4ef", fg: WHITE },
  "Hugging Face": { bg: "#ffd21e", fg: "#0d0d0d" },
  "Z.ai": { bg: "#1f63ec", fg: WHITE },
  Moonshot: { bg: "#16191e", fg: WHITE },
  IBM: { bg: "#0f62fe", fg: WHITE },
  Nous: { bg: "#3c3c3c", fg: WHITE },
  NeuralGTR: { bg: "#0d0d0d", fg: WHITE },
};
export type Mark = { d: string; o?: number }[];
type More = typeof import("./brand-marks");

/** A model maker's mark; without `more` (brand-marks.ts, loaded when needed) only the few the website shows too. */
export function makerMark(maker: string, more?: More): Mark | undefined {
  const paths = MAKER_PATHS[maker] ?? (maker === "DeepSeek" ? PATHS.deepseek : undefined);
  return paths?.map((d) => ({ d })) ?? (maker === "Hugging Face" ? APP_PATHS["Hugging Face"] : undefined) ?? more?.MAKER_MARKS[maker];
}

/** What a provider's tile is made of, for a client that draws it itself: no colours is the quiet tile, no mark the plain server. */
export interface TileView {
  brand: Brand | null;
  mark: Mark;
}

export async function providerTile(kind: ProviderKind): Promise<TileView> {
  const mark = PATHS[kind]?.map((d) => ({ d })) ?? (await import("./brand-marks")).PROVIDER_MARKS[kind];
  return { brand: (mark || kind === "custom" ? PROVIDER_BRANDS[kind] : undefined) ?? null, mark: mark ?? [] };
}

export function makerTile(maker: string, more: More): TileView {
  const mark = makerMark(maker, more);
  return { brand: (mark && MAKER_BRANDS[maker]) ?? null, mark: mark ?? [] };
}

/** A connector's (lib/connectors/directory.ts id). */
export function connectorTile(id: string, more: More): TileView {
  const c = more.CONNECTOR_MARKS[id];
  return { brand: c?.bg && c.fg ? { bg: c.bg, fg: c.fg } : null, mark: c?.mark ?? [] };
}
