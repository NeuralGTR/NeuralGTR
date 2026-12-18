/**
 * `ngtr models import <hf-repo | folder> [--quant Q4_K_M] [--out <folder>] [--data <folder>]`
 * (docs/product/local-models.md#importing-safetensors-weights): Safetensors weights to a GGUF, with the same code the
 * desktop app runs (src/local-convert.ts) and its lifecycle (src/local-convert-machine.ts). The sizes and the fit are
 * shown before it starts; too little disk refuses it; Ctrl+C stops it and deletes what it made. The finished GGUF is
 * added to the local models `ngtr models serve` runs (cli/local-models.ts dispatches here).
 */

import { existsSync, statSync } from "node:fs";
import path from "node:path";

import { envLocale, translator } from "../src/i18n.js";
import { ImportFailure, findQuantize, findUv, readSource, runImport, thisComputer } from "../src/local-convert.js";
import { IDLE, overall, preview, transition, type ImportEvent, type ImportState, type Source } from "../src/local-convert-machine.js";
import { DEFAULT_QUANT, IMPORT_QUANTS, quantOk, type ImportError, type ImportQuant } from "../src/local-convert-rules.js";
import { hfOrigin, repoIdOk } from "../src/local-rules.js";

const say = translator("ngtr.import", envLocale);

/** A size or count in the unit that reads best: 2.4 GB, 135 MB; 4.0B, 135M weights. */
const amount = (n: number, big: string, small: string) => (n >= 1e9 ? `${(n / 1e9).toFixed(n >= 10e9 ? 0 : 1)} ${big}` : `${Math.max(1, Math.round(n / 1e6))} ${small}`);
const gb = (n: number) => amount(n, "GB", "MB");

/** A folder on disk, a repository id, or a Hugging Face link to one. */
export function sourceOf(raw: string, origin: string): Source | null {
  if (existsSync(raw)) return statSync(raw).isDirectory() ? { source: path.resolve(raw), remote: false } : null;
  const m = /^https:\/\/(?:huggingface\.co|hf\.co)\/([^/]+\/[^/?#]+)\/?$/.exec(raw) ?? (raw.startsWith(`${origin}/`) ? /^https:\/\/[^/]+\/([^/]+\/[^/?#]+)\/?$/.exec(raw) : null);
  const repo = m ? m[1] : raw;
  return repoIdOk(repo) ? { source: repo, remote: true } : null;
}

export function parseImport(argv: string[], data: string): { source: string; quant: ImportQuant; out: string; data: string } | string {
  let quant: ImportQuant = DEFAULT_QUANT;
  let out: string | null = null;
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--quant") {
      const q = argv[++i];
      if (!quantOk(q)) return say("quantIsOneOf", { value: IMPORT_QUANTS.join(", ") });
      quant = q.toUpperCase() as ImportQuant;
    } else if (a === "--out") {
      const o = argv[++i];
      if (!o) return say("outNeedsAFolder");
      out = path.resolve(o);
    } else if (a === "--data") {
      const d = argv[++i];
      if (!d) return say("outNeedsAFolder");
      data = path.resolve(d);
    } else if (a.startsWith("-")) return say("unknownOption", { a });
    else rest.push(a);
  }
  if (rest.length !== 1) return say("usage");
  // By default beside the models `ngtr models pull` downloads.
  return { source: rest[0], quant, out: out ?? path.join(data, "models"), data };
}

const words = (e: ImportError, detail: string): string =>
  ({
    source: detail === "pickled" ? say("errors.pickled") : detail === "no-config" ? say("errors.noConfig") : detail === "gguf" ? say("errors.gguf") : detail === "no-weights" ? say("errors.noWeights") : say("errors.source", { detail }),
    disk: say("errors.disk"),
    "no-uv": say("errors.noUv"),
    "no-quantize": say("errors.noQuantize"),
    "converter-download": say("errors.converterDownload", { detail }),
    "converter-checksum": say("errors.converterChecksum"),
    convert: say("errors.convert", { detail }),
    unsupported: say("errors.unsupported", { detail }),
    quantize: say("errors.quantize", { detail }),
    download: say("errors.download", { detail }),
    gated: say("errors.gated"),
  })[e];

/** `ngtr models import`; `add` puts the finished file in the local models list. Resolves to the exit code. */
export async function importCommand(argv: string[], o: { data: string; llamaServer: string | null; add: (data: string, file: string) => string }): Promise<number> {
  const args = parseImport(argv, o.data);
  if (typeof args === "string") {
    process.stderr.write(`ngtr: ${args}\n`);
    return 2;
  }
  const origin = hfOrigin(process.env.HF_ENDPOINT) ?? "https://huggingface.co";
  const source = sourceOf(args.source, origin);
  if (!source) {
    process.stderr.write(`ngtr: ${say("notASource", { source: args.source })}\n`);
    return 2;
  }
  const token = process.env.HF_TOKEN?.trim() || undefined;
  const stop = new AbortController();
  let s: ImportState = IDLE;
  const tty = !!process.stderr.isTTY;
  let shown = "";
  const show = () => {
    if (s.status !== "working") return;
    const p = overall(s);
    // In a terminal one line that updates; in a log, one line per step.
    const line = say("progress", { step: s.step, percent: p === null || !tty ? "" : `${Math.round(p * 100)}%` });
    if (line === shown) return;
    shown = line;
    process.stderr.write(tty ? `\r\x1b[2K${line}` : `${line}\n`);
  };
  const dispatch = (e: ImportEvent) => {
    s = transition(s, e);
    show();
  };
  const onInt = () => {
    stop.abort();
    dispatch({ type: "cancel" });
  };
  process.on("SIGINT", onInt);
  try {
    dispatch({ type: "check", attempt: 1, source, quant: args.quant });
    const read = await readSource(source, { origin, token, signal: stop.signal });
    dispatch({ type: "checked", attempt: 1, params: read.params, download: read.download, hw: thisComputer(existsSync(args.out) ? args.out : path.dirname(args.out)) });
    const p = preview(s);
    if (!p || p.params <= 0) throw new ImportFailure("source", say("noWeightsCounted"));
    process.stderr.write(
      say("summary", {
        source: source.source,
        params: amount(p.params, "billion", "million"),
        download: p.download ? say("downloads", { size: gb(p.download) }) : "",
        quant: args.quant,
        size: gb(p.result),
        disk: gb(p.disk),
        fit: p.fit.level,
        need: gb(p.fit.need),
      }),
    );
    if (p.diskShort) throw new ImportFailure("disk");
    dispatch({ type: "start", attempt: 1 });
    if (s.status !== "working") throw new ImportFailure("disk");
    const quantize = findQuantize(o.llamaServer);
    const done = await runImport({ attempt: 1, source, quant: args.quant, files: read.files, work: path.join(args.data, "convert"), outDir: args.out, uv: findUv(), quantize, origin, token, signal: stop.signal, emit: dispatch });
    dispatch({ type: "done", attempt: 1, ...done });
    if (tty) process.stderr.write("\r\x1b[2K");
    const id = o.add(args.data, done.file);
    process.stdout.write(say("done", { file: done.file, size: gb(done.size), id }));
    return 0;
  } catch (e) {
    if (tty && shown) process.stderr.write("\r\x1b[2K");
    if (stop.signal.aborted) {
      process.stderr.write(say("stopped"));
      return 130;
    }
    const f = e instanceof ImportFailure ? e : new ImportFailure("convert", e instanceof Error ? e.message : String(e));
    process.stderr.write(`ngtr: ${words(f.error, f.message === f.error ? "" : f.message)}\n`);
    return 1;
  } finally {
    process.off("SIGINT", onInt);
  }
}
