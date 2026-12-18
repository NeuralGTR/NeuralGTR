/**
 * Importing a model published as Safetensors weights (docs/product/local-models.md#importing-safetensors-weights): the
 * rules, pure so they can be tested as tables. local-convert.ts runs them: it gets the weights (a folder on disk, or a
 * Hugging Face repository), converts them to GGUF with llama.cpp's own `convert_hf_to_gguf.py` (pinned in
 * llama-convert.json, checked by SHA-256, run by `uv`) and quantizes the result with the bundled `llama-quantize`.
 * The lifecycle is local-convert-machine.ts.
 *
 * Only data files are taken from a repository: the weights, the configuration and the tokenizer. Python files (which
 * `trust_remote_code` would run) and pickled weights (`.bin`, `.pt`, which can run code when loaded) are never
 * downloaded or read, so a model in those formats is refused.
 */

import { bitsOf, fitOf, repoIdOk, type Fit, type Hardware } from "./local-rules.js";

const GB = 1e9;

/** The sizes offered, most used first; Q4_K_M unless another is picked. F16 is the conversion itself, unquantized. */
export const IMPORT_QUANTS = ["Q4_K_M", "Q5_K_M", "Q6_K", "Q8_0", "Q3_K_M", "F16"] as const;
export type ImportQuant = (typeof IMPORT_QUANTS)[number];
export const DEFAULT_QUANT: ImportQuant = "Q4_K_M";

export const quantOk = (q: unknown): q is ImportQuant => typeof q === "string" && (IMPORT_QUANTS as readonly string[]).includes(q.toUpperCase());

/** A repository id (`owner/name`) or a Hugging Face link to one (or to the HF_ENDPOINT mirror), else null. */
export function repoFromLink(raw: string, origin: string): string | null {
  const text = raw.trim();
  const m = /^https:\/\/(?:huggingface\.co|hf\.co)\/([^/]+\/[^/?#]+)\/?$/.exec(text) ?? (text.startsWith(`${origin}/`) ? /^https:\/\/[^/]+\/([^/]+\/[^/?#]+)\/?$/.exec(text) : null);
  const repo = m ? m[1] : text;
  return repoIdOk(repo) ? repo : null;
}

/** The files a conversion reads, at the top of the repository or folder. */
const DATA_FILE = /^(?:[\w.-]+\.safetensors|model\.safetensors\.index\.json|config\.json|generation_config\.json|tokenizer\.json|tokenizer_config\.json|special_tokens_map\.json|added_tokens\.json|tokenizer\.model|vocab\.json|vocab\.txt|merges\.txt|chat_template\.jinja|chat_template\.json|preprocessor_config\.json)$/;
/** Weights in pickle formats, which can run code when loaded. */
const PICKLED = /\.(bin|pt|pth|ckpt|pkl)$/i;

export const dataFile = (name: string) => !name.includes("/") && !name.includes("\\") && name.length <= 200 && DATA_FILE.test(name) && !name.startsWith(".");

export interface SourceFile {
  path: string;
  size: number;
}

export type SourceProblem = "no-weights" | "pickled" | "no-config" | "gguf";

/** What to take from a repository's or folder's files, or why it can't be imported. */
export function sourceFiles(files: SourceFile[]): { files: SourceFile[]; weights: number } | { error: SourceProblem } {
  const top = files.filter((f) => !f.path.includes("/"));
  const take = top.filter((f) => dataFile(f.path));
  const weights = take.filter((f) => f.path.endsWith(".safetensors"));
  if (!weights.length) {
    if (files.some((f) => /\.gguf$/i.test(f.path))) return { error: "gguf" };
    return { error: top.some((f) => PICKLED.test(f.path)) ? "pickled" : "no-weights" };
  }
  if (!take.some((f) => f.path === "config.json")) return { error: "no-config" };
  return { files: take, weights: weights.reduce((n, f) => n + f.size, 0) };
}

/** Bytes per value of each Safetensors type. */
const DTYPE_BYTES: Record<string, number> = { F64: 8, I64: 8, U64: 8, F32: 4, I32: 4, U32: 4, F16: 2, BF16: 2, I16: 2, U16: 2, F8_E4M3: 1, F8_E5M2: 1, I8: 1, U8: 1, BOOL: 1 };

/** The number of weights a Safetensors header describes (its JSON, after the 8-byte length). */
export function paramsOf(header: unknown): number {
  if (!header || typeof header !== "object") return 0;
  let n = 0;
  for (const [name, t] of Object.entries(header as Record<string, unknown>)) {
    if (name === "__metadata__" || !t || typeof t !== "object") continue;
    const { shape, dtype } = t as { shape?: unknown; dtype?: unknown };
    if (!Array.isArray(shape) || typeof dtype !== "string" || !(dtype in DTYPE_BYTES)) continue;
    n += shape.reduce((p: number, d) => p * (typeof d === "number" && d >= 0 ? d : 0), 1);
  }
  return n;
}

/** Hugging Face's count of a repository's weights (`expand[]=safetensors`), or 0. */
export function paramsFromApi(json: unknown): number {
  const s = json && typeof json === "object" ? (json as { safetensors?: { total?: unknown } }).safetensors : undefined;
  return typeof s?.total === "number" && s.total > 0 ? s.total : 0;
}

export interface ImportSizes {
  params: number;
  /** The weights to download (0 for a folder already on disk). */
  download: number;
  /** The 16-bit conversion, kept only until it is quantized. */
  converted: number;
  /** The model it makes. */
  result: number;
  /** Free disk it needs at most (the download, the conversion and the result side by side) with 1 GB to spare. */
  disk: number;
}

export function importSizes(params: number, quant: ImportQuant, download: number): ImportSizes {
  const converted = params * 2;
  const result = quant === "F16" ? converted : Math.round((params * bitsOf(quant)) / 8);
  const disk = download + converted + (quant === "F16" ? 0 : result) + GB;
  return { params, download, converted, result, disk };
}

/** Whether it can start here: enough disk (a hard stop), and how the result would run (shown, never a stop). */
export function importCheck(sizes: ImportSizes, hw: Hardware): { fit: Fit; diskShort: boolean } {
  return { fit: fitOf({ size: sizes.result }, hw), diskShort: hw.freeDisk !== null && hw.freeDisk < sizes.disk };
}

/** The result's file name: the model's name and the size, nothing a path could hide in. */
export function resultName(source: string, quant: ImportQuant): string {
  const base = source.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "model";
  const clean = base.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[.-]+|[.-]+$/g, "").slice(0, 80) || "model";
  return `${clean}-${quant}.gguf`;
}

/** How far a step is, from a line of its output: the converter's progress bar, or llama-quantize's tensor count. */
export function progressOf(line: string): number | null {
  const bar = /Writing:\s+(\d{1,3})%\|/.exec(line);
  if (bar) return Math.min(1, Number(bar[1]) / 100);
  const tensors = /^\[\s*(\d+)\/\s*(\d+)\]/.exec(line.trim());
  if (tensors && Number(tensors[2]) > 0) return Math.min(1, Number(tensors[1]) / Number(tensors[2]));
  return null;
}

/** The converter's command: `uv` runs it with the release's own requirements, in a Python it manages. */
export function convertCommand(o: { uv: string; tree: string; source: string; out: string; quant: ImportQuant }): { file: string; args: string[] } {
  const sep = o.tree.includes("\\") ? "\\" : "/";
  return {
    file: o.uv,
    args: [
      "run",
      "--no-project",
      "--python",
      "3.12",
      "--with-requirements",
      [o.tree, "requirements", "requirements-convert_hf_to_gguf.txt"].join(sep),
      "python",
      [o.tree, "convert_hf_to_gguf.py"].join(sep),
      o.source,
      "--outfile",
      o.out,
      // F16 is what was asked for; otherwise the most faithful 16-bit type, which llama-quantize then reduces.
      "--outtype",
      o.quant === "F16" ? "f16" : "auto",
    ],
  };
}

export const quantizeCommand = (o: { quantize: string; input: string; out: string; quant: ImportQuant }) => ({ file: o.quantize, args: [o.input, o.out, o.quant] });

/** What went wrong, for the words the user sees. */
export type ImportError =
  | "source"
  | "disk"
  | "no-uv"
  | "no-quantize"
  | "converter-download"
  | "converter-checksum"
  | "convert"
  | "unsupported"
  | "quantize"
  | "download"
  | "gated";

/** The converter's last lines say the architecture isn't one it knows. */
export const unsupported = (log: string) => /Model \S+ is not supported|not supported yet|NotImplementedError/.test(log);
