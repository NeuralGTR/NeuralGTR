/**
 * Python that a model wrote in a chat, for the native app (docs/product/desktop-core.md#python). It runs as in the web app, with
 * Pyodide in a browser's worker (web/src/lib/chat/python-runner.ts): the window opens this page in the system's web view, too
 * small to be seen, and hands the code in and the output back. The page reaches Pyodide's own files and nothing else.
 */

import { randomBytes } from "node:crypto";

import { PYODIDE_URL, PYTHON, pythonIn, type RunResult } from "@/lib/chat/python-runner";

/** Longer than the page's own limit and its start: the window or its page is gone. */
const GONE_MS = 100_000;

/** What runs in the page, beside `pythonIn`. It is written out as text, so it uses nothing from around it. */
/* v8 ignore start */
function serve(run: ReturnType<typeof pythonIn>): void {
  const say = (m: object) => (window as unknown as { ipc: { postMessage(s: string): void } }).ipc.postMessage(JSON.stringify(m));
  const running = new Map<number, AbortController>();
  addEventListener("everglass", (e) => {
    const m = JSON.parse(String((e as CustomEvent).detail)) as { id: number; code?: string; stop?: true };
    if (m.stop) return running.get(m.id)?.abort();
    const stop = new AbortController();
    running.set(m.id, stop);
    void run(m.code ?? "", stop.signal)
      .catch((error) => ({ ok: false, unavailable: true, output: String(error) }))
      .then((r) => {
        running.delete(m.id);
        say({ id: m.id, ok: r.ok === true, unavailable: r.unavailable === true, output: String(r.output) });
      });
  });
  say({ ready: true });
}
/* v8 ignore stop */

/**
 * The worker takes the page's policy with it: scripts and data come from Pyodide's folder alone, so what the code reads can't be sent
 * anywhere. `unsafe-eval` is what WebAssembly needs in older web views. `inEngine`: the page is for the browser engine, where it has no
 * origin and so another kind of worker. That one takes the policy with it there too, and only it is allowed then.
 */
export function pythonPage(inEngine = false): string {
  const nonce = randomBytes(18).toString("base64");
  const policy = `default-src 'none'; script-src 'nonce-${nonce}' ${PYODIDE_URL} 'unsafe-eval' 'wasm-unsafe-eval'; worker-src ${inEngine ? "data:" : "blob:"}; connect-src ${PYODIDE_URL}; frame-src 'none'; base-uri 'none'; form-action 'none'`;
  const given = [...PYTHON, inEngine].map((x) => JSON.stringify(x).replaceAll("<", "\\u003c")).join(",");
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><title>Python</title></head>
<body><script nonce="${nonce}">(${serve.toString()})((${pythonIn.toString()})(${given}));</script></body></html>`;
}

export function openPython(notice: (channel: string, data: unknown) => void, able: (is: boolean) => void) {
  const waiting = new Map<number, (r: RunResult) => void>();
  let is = false;
  /** The chats' thread counts its own, from one again each time it starts. */
  const ids = new Map<number, number>();
  let last = 0;
  const end = (r: RunResult) => [...waiting.values()].forEach((done) => done(r));

  return {
    /** What the window calls. */
    calls: {
      /** Whether it can show the page, and in the browser engine; the page, when it can. */
      "app:python": (a: Record<string, unknown>) => {
        is = a.able === true;
        // Whatever ran was in the page before.
        end({ ok: false, unavailable: true, output: "Python stopped before it was done." });
        able(is);
        return is ? { page: pythonPage(a.engine === true) } : null;
      },
      "app:python-done": (a: Record<string, unknown>) => {
        waiting.get(Number(a.id))?.({ ok: a.ok === true, output: typeof a.output === "string" ? a.output : "", ...(a.unavailable === true ? { unavailable: true } : {}) });
        return null;
      },
    } as Record<string, (a: Record<string, unknown>) => unknown>,
    /** What the chats' thread calls. */
    able: () => is,
    run(a: Record<string, unknown>): Promise<RunResult> {
      if (!is) return Promise.resolve({ ok: false, unavailable: true, output: "Python can't run on this computer." });
      const id = ++last;
      const theirs = Number(a.id);
      ids.set(theirs, id);
      return new Promise((resolve) => {
        const timer = setTimeout(() => done({ ok: false, output: "Python didn't answer." }), GONE_MS);
        const done = (r: RunResult) => {
          clearTimeout(timer);
          waiting.delete(id);
          if (ids.get(theirs) === id) ids.delete(theirs);
          resolve(r);
        };
        waiting.set(id, done);
        notice("app:python", { id, code: String(a.code ?? "") });
      });
    },
    stop(a: Record<string, unknown>): void {
      const id = ids.get(Number(a.id));
      if (id === undefined || !waiting.has(id)) return;
      notice("app:python", { id, stop: true });
      waiting.get(id)?.({ ok: false, output: "Stopped." });
    },
  };
}
