/**
 * Runs Python in a Web Worker with Pyodide (CPython compiled to WebAssembly), loaded
 * from the library mirror (lib/cdn.ts, jsDelivr by default). The code is sandboxed by the browser: no access to the page,
 * the user's files or our servers. Each run gets a time limit; a stuck run kills the
 * worker, and the next run starts a fresh one.
 */

import { cdnUrl } from "@/lib/cdn";

export const PYODIDE_URL = cdnUrl("pyodide/v314.0.7/full/");
const TIMEOUT_MS = 60_000;
/** A runaway print loop stops here; the chat cuts what the model reads (PYTHON_OUTPUT_CHARS) and keeps the rest (read_output). */
const MAX_OUTPUT = 2_000_000;

// A module worker importing pyodide.mjs (classic importScripts from a blob worker is
// blocked cross-origin in some browsers).
// A request that WebKit refuses fails with an error that has no stack, and Pyodide then never tells the code that waits for
// it: a new error has one.
const workerCode = (from: string) => `
const ask = self.fetch;
self.fetch = (...what) => ask(...what).catch((e) => { throw new TypeError(e.message); });
let ready = null;
self.onmessage = async (e) => {
  const { id, code } = e.data;
  let out = "";
  try {
    ready ??= import("${from}pyodide.mjs").then((m) => m.loadPyodide({ indexURL: "${from}" }));
    const py = await ready;
    py.setStdout({ batched: (s) => (out += s + "\\n") });
    py.setStderr({ batched: (s) => (out += s + "\\n") });
    await py.loadPackagesFromImports(code);
    const value = await py.runPythonAsync(code);
    if (value !== undefined && value !== null) out += String(value) + "\\n";
    self.postMessage({ id, ok: true, output: out });
  } catch (err) {
    const loaded = await ready?.then(() => true, () => false);
    if (!loaded) ready = null;
    self.postMessage({ id, ok: false, unavailable: !loaded, output: loaded ? out + String(err && err.message ? err.message : err) : "Python could not start (Pyodide failed to load; are you online?)." });
  }
};`;

export interface RunResult {
  ok: boolean;
  output: string;
  /** Python itself could not start (offline, CDN blocked); nothing ran. */
  unavailable?: boolean;
}

export type RunPython = (code: string, signal?: AbortSignal) => Promise<RunResult>;

/**
 * Runs code in one worker of `source`, started when it is needed. It is also written out as text, into the page that runs Python
 * for the native app (desktop/src/app-host/python.ts), so it uses nothing from around it. `inAddress`: the worker's address has the
 * source in it, as Chromium starts no module worker from a blob in a page without an origin.
 */
export function pythonIn(source: string, timeoutMs: number, maxOutput: number, inAddress = false): RunPython {
  let worker: Worker | null = null;
  let seq = 0;
  return (code, signal) => {
    worker ??= new Worker(inAddress ? `data:text/javascript,${encodeURIComponent(source)}` : URL.createObjectURL(new Blob([source], { type: "text/javascript" })), { type: "module" });
    const w = worker;
    const id = ++seq;
    return new Promise((resolve) => {
      const finish = (r: RunResult, kill = false) => {
        clearTimeout(timer);
        w.removeEventListener("message", onMessage);
        w.removeEventListener("error", onError);
        signal?.removeEventListener("abort", onAbort);
        if (kill) {
          w.terminate();
          if (worker === w) worker = null;
        }
        const output = r.output.trimEnd();
        resolve({ ok: r.ok, unavailable: r.unavailable, output: output.length > maxOutput ? `${output.slice(0, maxOutput)}\n[output truncated]` : output });
      };
      const onMessage = (e: MessageEvent<RunResult & { id: number }>) => {
        if (e.data.id === id) finish(e.data);
      };
      // Worker script failed (e.g. offline, so Pyodide could not load).
      const onError = () => finish({ ok: false, unavailable: true, output: "Python could not start (Pyodide failed to load; are you online?)." }, true);
      const onAbort = () => finish({ ok: false, output: "Stopped." }, true);
      const timer = setTimeout(() => finish({ ok: false, output: `Timed out after ${timeoutMs / 1000} s.` }, true), timeoutMs);
      w.addEventListener("message", onMessage);
      w.addEventListener("error", onError);
      signal?.addEventListener("abort", onAbort);
      w.postMessage({ id, code });
    });
  };
}

/** What {@link pythonIn} is given, here and in the native app's page. */
export const PYTHON = [workerCode(PYODIDE_URL), TIMEOUT_MS, MAX_OUTPUT] as const;

/** Where Python runs when it isn't in this page's own worker. */
export interface PythonPlace {
  ready: () => boolean;
  run: RunPython;
}
let place: PythonPlace | null = null;
export const setPythonPlace = (p: PythonPlace | null): void => void (place = p);

/**
 * Whether Python can run here: it needs a browser's worker, which also holds it in, or a place that says it can (the native
 * app's window, docs/product/desktop-core.md#python). Without one the tool isn't offered.
 */
export const pythonRuns = () => (place ? place.ready() : typeof Worker !== "undefined");

const inPage = pythonIn(...PYTHON);
export const runPython: RunPython = (code, signal) => (place ? place.run : inPage)(code, signal);
