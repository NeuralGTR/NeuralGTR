/**
 * Code mode (docs/product/desktop.md#code-mode): the agent's `run_script` tool runs a short JavaScript program that
 * calls several tools in one step. The program runs in QuickJS compiled to WebAssembly, a separate JavaScript engine
 * with no file system, network, process or timers of its own: the only things it can reach are `tools.<name>(args)`,
 * `console.log` and its return value. Every `tools.*` call goes back to the agent loop as one tool call of its own
 * (`call`), with the same deny rules, approvals, sandbox and formatter as when the model calls it directly. Calls run
 * one at a time, in order, so approvals are asked one by one.
 *
 * The engine itself is passed in (`ScriptEngine`): only the desktop agent host's Node process loads it
 * (`node/script-engine.ts`), so the web app's page bundle never contains the WebAssembly build.
 */

import type { QuickJSContext, QuickJSHandle, QuickJSWASMModule } from "quickjs-emscripten-core";

import type { ScriptMcpTool } from "./mcp-script";

/** Limits on one script. Time is counted only while the script itself runs, never while a tool call or approval is waited on. */
export const SCRIPT_LIMITS = { calls: 40, cpuMs: 5_000, memoryBytes: 64 * 1024 * 1024, logChars: 20_000 } as const;

export interface ScriptResult {
  ok: boolean;
  /** What the script logged, its return value and its error, for the model. */
  output: string;
}

/** One inner call: resolves with its output, or rejects with why it failed (refused, declined, the tool's error). */
export type ScriptCall = (name: string, args: Record<string, unknown>) => Promise<string>;

/** The QuickJS module scripts run in: loaded once, and dropped if freeing it left it unusable. */
export interface ScriptEngine {
  get(): Promise<QuickJSWASMModule>;
  drop(): void;
}

const show = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v, null, 2) ?? String(v));

/**
 * The code to evaluate: the body of an async function, or a whole function (`async function () { ... }`,
 * `async () => { ... }`) that models often send instead, which is called for them.
 */
function program(source: string): string {
  const s = source.trim().replace(/;\s*$/, "");
  if (/^(?:async\s+)?function\b/.test(s) && closesAtEnd(s, s.indexOf("{"))) return `(${s})()`;
  if (/^(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*=>/.test(s)) {
    const body = s.slice(s.indexOf("=>") + 2).trimStart();
    if (!body.startsWith("{") || closesAtEnd(s, s.indexOf("{", s.indexOf("=>")))) return `(${s})()`;
  }
  return `(async () => {\n${source}\n})()`;
}

/** Whether the brace at `open` closes at the end of `s`: the whole script is that one function. */
function closesAtEnd(s: string, open: number): boolean {
  if (open < 0) return false;
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    const c = s[i];
    if (c === '"' || c === "'" || c === "`") {
      for (i++; i < s.length; i++) {
        if (s[i] === "\\") i++;
        else if (s[i] === c) break;
      }
    } else if (c === "/" && s[i + 1] === "/") {
      i = s.indexOf("\n", i);
      if (i < 0) return false;
    } else if (c === "/" && s[i + 1] === "*") {
      i = s.indexOf("*/", i + 2);
      if (i < 0) return false;
      i++;
    } else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return s.slice(i + 1).trim() === "";
  }
  return false;
}

/**
 * Runs `source` (the body of an async function) with `tools.<name>` for each of `tools`, and for each of `mcp`
 * (docs/product/desktop.md#mcp-tools-in-code-mode) `mcp.<server>.<tool>` plus `describeTool("server.tool")`.
 */
export async function runScript(
  source: string,
  o: { tools: readonly string[]; mcp?: readonly ScriptMcpTool[]; call: ScriptCall; signal: AbortSignal; engine: ScriptEngine },
): Promise<ScriptResult> {
  const vm: QuickJSContext = (await o.engine.get()).newContext();
  const runtime = vm.runtime;
  runtime.setMemoryLimit(SCRIPT_LIMITS.memoryBytes);
  runtime.setMaxStackSize(1024 * 1024);
  let cpu = 0;
  let sliceStart = 0;
  let calls = 0;
  let log = "";
  let queue: Promise<unknown> = Promise.resolve();
  // Promises of tool calls still running: disposed before the engine is, or freeing it fails.
  const open = new Set<{ dispose: () => void }>();
  // Interrupts a script that runs too long between tool calls (an endless loop), or one the user stopped.
  runtime.setInterruptHandler(() => o.signal.aborted || cpu + (Date.now() - sliceStart) > SCRIPT_LIMITS.cpuMs);
  const run = <T,>(f: () => T): T => {
    sliceStart = Date.now();
    try {
      return f();
    } finally {
      cpu += Date.now() - sliceStart;
    }
  };
  const pump = () => {
    if (!vm.alive) return;
    run(() => runtime.executePendingJobs());
  };

  try {
    const consoleObj = vm.newObject();
    const logFn = vm.newFunction("log", (...args: QuickJSHandle[]) => {
      const line = args.map((a) => show(vm.dump(a))).join(" ");
      if (log.length < SCRIPT_LIMITS.logChars) log += `${line}\n`;
    });
    for (const k of ["log", "info", "warn", "error"]) vm.setProp(consoleObj, k, logFn);
    vm.setProp(vm.global, "console", consoleObj);
    logFn.dispose();
    consoleObj.dispose();

    /** A function that calls the tool `name`; `label` is how the script wrote it, for error messages. */
    const toolFn = (name: string, label: string) =>
      vm.newFunction(name, (argHandle?: QuickJSHandle) => {
        const d = vm.newPromise();
        open.add(d);
        const raw: unknown = argHandle ? vm.dump(argHandle) : {};
        const args = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
        const settle = (ok: boolean, text: string) => {
          if (!vm.alive || !open.delete(d)) return;
          const h = ok ? vm.newString(text) : vm.newError(text);
          (ok ? d.resolve : d.reject)(h);
          h.dispose();
          d.dispose();
          pump();
        };
        let result: Promise<string>;
        if (!args) result = Promise.reject(new Error(`${label} takes one object of arguments, like ${label}({ ... }).`));
        else if (++calls > SCRIPT_LIMITS.calls) result = Promise.reject(new Error(`A script can make at most ${SCRIPT_LIMITS.calls} tool calls.`));
        else {
          // One at a time, in the order the script made them.
          result = queue.then(() => (o.signal.aborted ? Promise.reject(new Error("Stopped.")) : o.call(name, args)));
          queue = result.catch(() => undefined);
        }
        // Settled later, never before d.handle is handed back to the script.
        result.then(
          (out) => settle(true, out),
          (e: unknown) => settle(false, e instanceof Error ? e.message : String(e)),
        );
        return d.handle;
      });
    const toolsObj = vm.newObject();
    for (const name of o.tools) {
      const fn = toolFn(name, `tools.${name}`);
      vm.setProp(toolsObj, name, fn);
      fn.dispose();
    }
    vm.setProp(vm.global, "tools", toolsObj);
    toolsObj.dispose();

    // MCP tools under their server's name, and their full descriptions on request (lib/agent/mcp-script.ts).
    const mcp = o.mcp ?? [];
    const mcpObj = vm.newObject();
    for (const server of new Set(mcp.map((t) => t.server))) {
      const serverObj = vm.newObject();
      for (const t of mcp.filter((x) => x.server === server)) {
        const fn = toolFn(t.name, `mcp.${server}.${t.tool}`);
        vm.setProp(serverObj, t.tool, fn);
        fn.dispose();
      }
      vm.setProp(mcpObj, server, serverObj);
      serverObj.dispose();
    }
    vm.setProp(vm.global, "mcp", mcpObj);
    mcpObj.dispose();
    const describeFn = vm.newFunction("describeTool", (h?: QuickJSHandle) => {
      const what = h ? String(vm.dump(h)) : "";
      const [server, tool] = what.includes(".") ? [what.slice(0, what.indexOf(".")), what.slice(what.indexOf(".") + 1)] : [what, ""];
      const own = mcp.filter((t) => t.server === server);
      const found = tool ? own.find((t) => t.tool === tool) : undefined;
      const text = found
        ? found.doc
        : own.length && !tool
        ? own.map((t) => t.doc.split("\n").slice(0, 2).join(" — ")).join("\n")
        : `No MCP tool "${what}". Servers: ${[...new Set(mcp.map((t) => t.server))].join(", ") || "none"}.`;
      return vm.newString(text);
    });
    vm.setProp(vm.global, "describeTool", describeFn);
    describeFn.dispose();

    const evaluate = (code: string): { value: QuickJSHandle } | { error: unknown } => {
      const r = run(() => vm.evalCode(code, "script.js"));
      if (!r.error) return { value: r.value };
      const err = vm.dump(r.error);
      r.error.dispose();
      return { error: err };
    };
    let evaluated = evaluate(program(source));
    // A script sent as a whole function (`async function () { ... }`, `async () => { ... }`) instead of its body:
    // models do this often, the meaning is clear, and a syntax error has no side effects to redo.
    if ("error" in evaluated && (evaluated.error as { name?: unknown } | null)?.name === "SyntaxError") evaluated = evaluate(`(${source})()`);
    if ("error" in evaluated) return { ok: false, output: withLog(log, `Error: ${errorText(evaluated.error)}`) };
    const settled = vm.resolvePromise(evaluated.value);
    evaluated.value.dispose();
    pump();
    const stopped = new Promise<"stopped">((r) => o.signal.addEventListener("abort", () => r("stopped"), { once: true }));
    const r = await Promise.race([settled, stopped]);
    if (r === "stopped") return { ok: false, output: withLog(log, "Stopped.") };
    if (r.error) {
      const err = vm.dump(r.error);
      r.error.dispose();
      const text = errorText(err);
      const why = /interrupted/i.test(text) ? `the script ran for more than ${SCRIPT_LIMITS.cpuMs / 1000} seconds of its own time and was stopped` : text;
      return { ok: false, output: withLog(log, `Error: ${why}`) };
    }
    const value: unknown = vm.dump(r.value);
    r.value.dispose();
    return { ok: true, output: withLog(log, value === undefined ? "" : `Returned: ${show(value)}`) || "The script finished without logging or returning anything." };
  } finally {
    // Tool calls still running finish in the loop; their results just have nowhere to go.
    for (const d of open) d.dispose();
    open.clear();
    try {
      if (vm.alive) vm.dispose();
    } catch {
      // A failed free can leave the engine unusable: the next script loads a fresh one.
      o.engine.drop();
    }
  }
}

const errorText = (e: unknown) =>
  e && typeof e === "object" && "message" in e ? `${String((e as { name?: unknown }).name ?? "Error") === "Error" ? "" : `${String((e as { name?: unknown }).name)}: `}${String((e as { message: unknown }).message)}` : show(e);

const withLog = (log: string, tail: string) => [log.trimEnd(), tail].filter(Boolean).join("\n");
