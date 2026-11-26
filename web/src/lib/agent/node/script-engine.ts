/**
 * The QuickJS engine for Code mode's `run_script` (docs/product/desktop.md#code-mode) and plugins' hooks
 * (docs/product/desktop.md#plugins). Only the agent host's Node
 * process loads it, never the page: the single-file build reaches for `fs` and can't go into the web app's bundle.
 */

import { newQuickJSWASMModuleFromVariant, type QuickJSWASMModule } from "quickjs-emscripten-core";

import type { RunScript } from "../loop";
import { runScript, type ScriptEngine } from "../script";

let engine: Promise<QuickJSWASMModule> | null = null;

/** The engine, loaded once; plugins' hooks run in it too (lib/agent/plugins.ts). */
export const quickjs: ScriptEngine = {
  get: () =>
    (engine ??= import("@jitl/quickjs-singlefile-cjs-release-sync").then((v) => newQuickJSWASMModuleFromVariant(v.default)).catch((e: unknown) => {
      engine = null;
      throw e;
    })),
  drop: () => {
    engine = null;
  },
};

/** The agent host's Code-mode runner (lib/agent/script.ts). */
export const runScriptInHost: RunScript = (source, o) => runScript(source, { ...o, engine: quickjs });
