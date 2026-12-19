"use client";

import { useEffect, useState } from "react";

import type { ProviderKind } from "@/lib/models/providers";

import { APP_PATHS, MAKER_PATHS, PATHS } from "./provider-logos";

/** A brand's tile colour and the mark's colour on it (the makers' own colours, as in LobeHub Icons' avatars). */
type Brand = { bg: string; fg: string };
const WHITE = "#ffffff";
const PROVIDER_BRANDS: Record<ProviderKind, Brand | undefined> = {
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
const MAKER_BRANDS: Record<string, Brand | undefined> = {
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
type Mark = { d: string; o?: number }[];
const marks = (paths: string[] | undefined): Mark | undefined => paths?.map((d) => ({ d }));

// The rest of the marks (brand-marks.ts) load the first time a tile shows (docs/product/web.md#loading-speed); until
// then a tile shows its colour alone.
type More = typeof import("./brand-marks");
let more: More | null = null;
let loading: Promise<More> | null = null;
function useMoreMarks(): More | null {
  const [m, setM] = useState(more);
  useEffect(() => {
    if (m) return;
    let live = true;
    (loading ??= import("./brand-marks").then((x) => (more = x))).then((x) => live && setM(x), () => undefined);
    return () => {
      live = false;
    };
  }, [m]);
  return m;
}

/** A tile: the mark on the brand's colour, or on a quiet tile; a service with no real mark shows a plain server. */
function Tile({ mark, brand, size, className, label }: { mark?: Mark; brand?: Brand; size: number; className: string; label?: string }) {
  const inner = Math.round(size * 0.5);
  return (
    <span
      aria-hidden
      className={`flex shrink-0 items-center justify-center font-semibold ring-1 ring-foreground/10 ring-inset ${brand ? "" : "bg-surface text-foreground"} ${className}`}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.3), fontSize: Math.round(size * 0.3), ...(brand ? { background: brand.bg, color: brand.fg } : {}) }}
    >
      {mark ? (
        <svg width={inner} height={inner} viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd">
          {mark.map((p) => (
            <path key={p.d} d={p.d} fillOpacity={p.o} />
          ))}
        </svg>
      ) : label ? (
        label
      ) : (
        <svg width={inner} height={inner} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" className="text-muted">
          <rect x="3.5" y="4" width="17" height="6.5" rx="1.5" />
          <rect x="3.5" y="13.5" width="17" height="6.5" rx="1.5" />
          <path d="M7.5 7.25h.01M7.5 16.75h.01" />
        </svg>
      )}
    </span>
  );
}

/**
 * A provider's or maker's mark on its brand colour, in a rounded square (the model picker, Settings → Models, the
 * running-models menu). Custom servers show `</>`; a service without a real mark shows a plain server, never a
 * letter that looks like a logo.
 */
export function BrandTile({ kind, maker, size = 36, className = "" }: { kind?: ProviderKind; maker?: string; name?: string; size?: number; className?: string }) {
  const m = useMoreMarks();
  const brand = (kind && PROVIDER_BRANDS[kind]) || (maker ? MAKER_BRANDS[maker] : undefined);
  const mark =
    (kind && (marks(PATHS[kind]) ?? m?.PROVIDER_MARKS[kind])) ||
    (maker ? (marks(MAKER_PATHS[maker]) ?? (maker === "DeepSeek" ? marks(PATHS.deepseek) : undefined) ?? (maker === "Hugging Face" ? APP_PATHS["Hugging Face"] : undefined) ?? m?.MAKER_MARKS[maker]) : undefined);
  return <Tile mark={mark} brand={mark || kind === "custom" ? brand : undefined} size={size} className={className} label={kind === "custom" ? "</>" : undefined} />;
}

/** A connector's mark (lib/connectors/directory.ts id) on its brand colour, in Settings → Connectors. */
export function ConnectorTile({ id, size = 36, className = "" }: { id: string; size?: number; className?: string }) {
  const c = useMoreMarks()?.CONNECTOR_MARKS[id];
  return <Tile mark={c?.mark} brand={c?.bg && c.fg ? { bg: c.bg, fg: c.fg } : undefined} size={size} className={className} />;
}
