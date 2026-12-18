/**
 * Importing Safetensors weights (docs/product/local-models.md#importing-safetensors-weights) as a state machine
 * (web/AGENTS.md#lifecycles-are-state-machines): one import at a time. local-convert.ts is the driver; this module has
 * the phases, the pure transition and the selectors the CLI and the app read.
 *
 * checking (the source's files and size) → checked (sizes and fit shown; the quantization can still change) → working
 * (getting the converter, downloading, converting, quantizing) → done | failed. Cancel from any phase returns to idle;
 * the driver then stops the running step and deletes what it made. Every result carries the attempt it belongs to, and
 * one from an earlier attempt is ignored.
 */

import { importCheck, importSizes, type ImportError, type ImportQuant, type ImportSizes } from "./local-convert-rules.js";
import type { Hardware } from "./local-rules.js";

export type ImportStep = "converter" | "download" | "convert" | "quantize";

export interface Source {
  /** `owner/name` on Hugging Face, or an absolute folder. */
  source: string;
  remote: boolean;
}

export type ImportState =
  | { status: "idle" }
  | { status: "checking"; attempt: number; source: Source; quant: ImportQuant }
  | { status: "checked"; attempt: number; source: Source; params: number; download: number; hw: Hardware; quant: ImportQuant }
  | { status: "working"; attempt: number; source: Source; quant: ImportQuant; sizes: ImportSizes; step: ImportStep; progress: number | null }
  | { status: "done"; attempt: number; file: string; size: number }
  | { status: "failed"; attempt: number; error: ImportError; detail: string };

export type ImportEvent =
  | { type: "check"; attempt: number; source: Source; quant: ImportQuant }
  | { type: "checked"; attempt: number; params: number; download: number; hw: Hardware }
  | { type: "quant"; quant: ImportQuant }
  | { type: "start"; attempt: number }
  | { type: "step"; attempt: number; step: ImportStep }
  | { type: "progress"; attempt: number; value: number }
  | { type: "done"; attempt: number; file: string; size: number }
  | { type: "failed"; attempt: number; error: ImportError; detail?: string }
  | { type: "cancel" };

export const IDLE: ImportState = { status: "idle" };

const current = (s: ImportState, attempt: number) => s.status !== "idle" && s.attempt === attempt;

export function transition(s: ImportState, e: ImportEvent): ImportState {
  switch (e.type) {
    case "check":
      // One at a time: a new check only from a phase that has ended.
      if (s.status === "checking" || s.status === "working") return s;
      return { status: "checking", attempt: e.attempt, source: e.source, quant: e.quant };
    case "checked":
      if (s.status !== "checking" || s.attempt !== e.attempt) return s;
      return { status: "checked", attempt: s.attempt, source: s.source, params: e.params, download: e.download, hw: e.hw, quant: s.quant };
    case "quant":
      return s.status === "checked" && s.quant !== e.quant ? { ...s, quant: e.quant } : s;
    case "start": {
      if (s.status !== "checked" || s.attempt !== e.attempt) return s;
      if (s.params <= 0) return { status: "failed", attempt: s.attempt, error: "source", detail: "" };
      const sizes = importSizes(s.params, s.quant, s.download);
      // Too little disk is refused here too, so no caller can start what the page wouldn't.
      if (importCheck(sizes, s.hw).diskShort) return { status: "failed", attempt: s.attempt, error: "disk", detail: "" };
      return { status: "working", attempt: s.attempt, source: s.source, quant: s.quant, sizes, step: "converter", progress: null };
    }
    case "step":
      return s.status === "working" && s.attempt === e.attempt && s.step !== e.step ? { ...s, step: e.step, progress: null } : s;
    case "progress":
      return s.status === "working" && s.attempt === e.attempt && s.progress !== e.value ? { ...s, progress: e.value } : s;
    case "done":
      return s.status === "working" && s.attempt === e.attempt ? { status: "done", attempt: s.attempt, file: e.file, size: e.size } : s;
    case "failed":
      return (s.status === "checking" || s.status === "working") && current(s, e.attempt) ? { status: "failed", attempt: e.attempt, error: e.error, detail: e.detail ?? "" } : s;
    case "cancel":
      return s.status === "idle" ? s : IDLE;
  }
}

// ---- Selectors ----

export const busy = (s: ImportState) => s.status === "checking" || s.status === "working";

/** What the checked import would take and make, and whether it may start. */
export function preview(s: ImportState): (ImportSizes & ReturnType<typeof importCheck>) | null {
  if (s.status !== "checked") return null;
  const sizes = importSizes(s.params, s.quant, s.download);
  return { ...sizes, ...importCheck(sizes, s.hw) };
}

export const canStart = (s: ImportState) => {
  const p = preview(s);
  return !!p && !p.diskShort && p.params > 0;
};

/** The whole import's progress, 0 to 1: the download and the conversion are most of the work. */
export function overall(s: ImportState): number | null {
  if (s.status !== "working") return s.status === "done" ? 1 : null;
  const weights: Record<ImportStep, [number, number]> = s.quant === "F16"
    ? { converter: [0, 0.02], download: [0.02, 0.5], convert: [0.5, 1], quantize: [1, 1] }
    : { converter: [0, 0.02], download: [0.02, 0.4], convert: [0.4, 0.75], quantize: [0.75, 1] };
  const [from, to] = weights[s.step];
  return from + (to - from) * (s.progress ?? 0);
}
