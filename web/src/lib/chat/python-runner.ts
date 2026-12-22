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
const WORKER = `
let ready = null;
self.onmessage = async (e) => {
  const { id, code } = e.data;
  let out = "";
  try {
    ready ??= import("${PYODIDE_URL}pyodide.mjs").then((m) => m.loadPyodide({ indexURL: "${PYODIDE_URL}" }));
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

let worker: Worker | null = null;
let seq = 0;

export interface RunResult {
  ok: boolean;
  output: string;
  /** Python itself could not start (offline, CDN blocked); nothing ran. */
  unavailable?: boolean;
}

/**
 * Whether Python can run here: it needs a browser's worker, which also holds it in. Without one (the native app's host,
 * docs/product/desktop-core.md#chats-settings-and-accounts) the tool isn't offered.
 */
export const pythonRuns = () => typeof Worker !== "undefined";

export function runPython(code: string, signal?: AbortSignal): Promise<RunResult> {
  worker ??= new Worker(URL.createObjectURL(new Blob([WORKER], { type: "text/javascript" })), { type: "module" });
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
      resolve({ ok: r.ok, unavailable: r.unavailable, output: output.length > MAX_OUTPUT ? `${output.slice(0, MAX_OUTPUT)}\n[output truncated]` : output });
    };
    const onMessage = (e: MessageEvent<RunResult & { id: number }>) => {
      if (e.data.id === id) finish(e.data);
    };
    // Worker script failed (e.g. offline, so Pyodide could not load).
    const onError = () =>
      finish({ ok: false, unavailable: true, output: "Python could not start (Pyodide failed to load; are you online?)." }, true);
    const onAbort = () => finish({ ok: false, output: "Stopped." }, true);
    const timer = setTimeout(() => finish({ ok: false, output: `Timed out after ${TIMEOUT_MS / 1000} s.` }, true), TIMEOUT_MS);
    w.addEventListener("message", onMessage);
    w.addEventListener("error", onError);
    signal?.addEventListener("abort", onAbort);
    w.postMessage({ id, code });
  });
}
