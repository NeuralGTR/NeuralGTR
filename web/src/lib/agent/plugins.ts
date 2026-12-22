/**
 * Plugins in the agent loop and the page (docs/product/code.md#plugins). The desktop main process finds them,
 * checks their plugin.json and asks before any is turned on (desktop/src/code/plugins.ts); only approved plugins reach
 * here, through the `code:plugins` call.
 *
 * A plugin's `hooks.js` defines functions named after the typed hook points below. Each call runs in a fresh QuickJS
 * context (the engine Code mode uses, lib/agent/script.ts): no file system, network, process, timers or tools, a
 * small time and memory budget, the event in as JSON and the answer out as JSON. An answer that doesn't fit the
 * point's type is ignored with a note, and a hook that throws or runs too long never stops the agent's work.
 */

import type { QuickJSContext } from "quickjs-emscripten-core";

import type { ScriptEngine } from "./script";

export interface PluginTheme {
  id: string;
  name: string;
  /** The built-in theme it starts from; tokens it doesn't set keep that theme's colors. */
  base: "light" | "dark";
  colors: Record<string, string>;
}

export type PluginSlot =
  | { slot: "composer"; label: string; prompt: string }
  | { slot: "inspector"; title: string; markdown: string }
  /** `/<plugin>:<name>` in the composer's menu. */
  | { slot: "command"; name: string; description: string; prompt: string }
  /** A page of the plugin's own (`file`, in its folder), in a sandboxed frame in the Inspector or under it in Settings. */
  | { slot: "panel"; id: string; title: string; file: string; place: "inspector" | "settings" };

/** Where an installed plugin came from, exactly: the version and its integrity, or the commit. */
export type PluginSource = { kind: "npm"; name: string; version: string; integrity: string } | { kind: "git"; url: string; commit: string; ref?: string };

/** What a plugin adds, by name. */
export interface PluginAdds {
  hooks: string[];
  themes: string[];
  buttons: string[];
  commands: string[];
  panels: string[];
}

/** A plugin as the desktop app lists it; `hooks`, `themes` and `slots` only once it is approved. */
export interface PluginInfo {
  id: string;
  scope: "user" | "project";
  name: string;
  version?: string;
  description?: string;
  dir: string;
  approved: boolean;
  error?: string;
  adds?: PluginAdds;
  /** Installed from npm or a git repository, so it can be updated and removed here. */
  source?: PluginSource;
  hooks?: string | null;
  themes?: PluginTheme[];
  slots?: PluginSlot[];
}

/** The hook points, what each gets, and what each may answer. */
export interface HookEvents {
  /** When a turn starts: text to add to the agent's instructions. */
  systemPrompt: { event: { project: string; mode: string }; result: string | { text: string } };
  /** Before a tool call runs (after it was approved): block it with a reason the agent sees, or add a note. */
  beforeTool: { event: { tool: string; args: Record<string, unknown> }; result: { block?: string; note?: string } };
  /** After a tool call: a note added to its result. */
  afterTool: { event: { tool: string; args: Record<string, unknown>; output: string; failed: boolean }; result: { note?: string } };
  /** When the agent ends its turn: feedback sends it back to work, like a turn_end hook that exits 2. */
  turnEnd: { event: { reply: string }; result: { feedback?: string } };
  /** When a session's first turn starts: context kept with the session and added to its instructions every turn. */
  sessionStart: { event: { project: string; mode: string; model: string }; result: { context?: string } };
  /**
   * When a call needs your approval, before you are asked: refuse it with a reason the agent sees, or add a note to
   * the question. There is no "allow": a plugin can make the agent more careful, never skip asking you.
   */
  permission: { event: { tool: string; args: Record<string, unknown>; mode: string }; result: { deny?: string; note?: string } };
  /** Before each model request: the temperature, top_p or longest reply for that request (nothing else in it). */
  modelRequest: {
    event: { model: string; step: number; tools: string[]; messages: number };
    result: { temperature?: number; top_p?: number; max_tokens?: number };
  };
}
export type HookPoint = keyof HookEvents;

export const HOOK_LIMITS = { cpuMs: 500, memoryBytes: 32 * 1024 * 1024, textChars: 4000 } as const;

const clipText = (s: string) => (s.length > HOOK_LIMITS.textChars ? `${s.slice(0, HOOK_LIMITS.textChars)}…` : s);
const str = (v: unknown) => (typeof v === "string" && v.trim() ? clipText(v.trim()) : undefined);

/** A hook's answer checked against its point's type: the cleaned answer, null for "nothing", or an error. */
export function readHookResult<P extends HookPoint>(point: P, v: unknown): { ok: true; value: HookEvents[P]["result"] | null } | { ok: false; error: string } {
  if (v === undefined || v === null) return { ok: true, value: null };
  const fields = (allowed: string[]) => {
    if (typeof v !== "object" || Array.isArray(v)) return null;
    const o = v as Record<string, unknown>;
    if (Object.keys(o).some((k) => !allowed.includes(k)) || Object.values(o).some((x) => x !== undefined && typeof x !== "string")) return null;
    return o;
  };
  const bad = (shape: string) => ({ ok: false as const, error: `${point} must return ${shape} or nothing.` });
  switch (point) {
    case "systemPrompt": {
      const text = typeof v === "string" ? str(v) : str(fields(["text"])?.text);
      return text ? { ok: true, value: text as HookEvents[P]["result"] } : bad("text or { text }");
    }
    case "beforeTool": {
      const o = fields(["block", "note"]);
      if (!o) return bad("{ block?: string, note?: string }");
      const value = { ...(str(o.block) ? { block: str(o.block) } : {}), ...(str(o.note) ? { note: str(o.note) } : {}) };
      return { ok: true, value: Object.keys(value).length ? (value as HookEvents[P]["result"]) : null };
    }
    case "afterTool": {
      const o = fields(["note"]);
      if (!o) return bad("{ note?: string }");
      return { ok: true, value: str(o.note) ? ({ note: str(o.note) } as HookEvents[P]["result"]) : null };
    }
    case "turnEnd": {
      const o = fields(["feedback"]);
      if (!o) return bad("{ feedback?: string }");
      return { ok: true, value: str(o.feedback) ? ({ feedback: str(o.feedback) } as HookEvents[P]["result"]) : null };
    }
    case "sessionStart": {
      const o = fields(["context"]);
      if (!o) return bad("{ context?: string }");
      return { ok: true, value: str(o.context) ? ({ context: str(o.context) } as HookEvents[P]["result"]) : null };
    }
    case "permission": {
      const o = fields(["deny", "note"]);
      if (!o) return bad("{ deny?: string, note?: string }");
      const value = { ...(str(o.deny) ? { deny: str(o.deny) } : {}), ...(str(o.note) ? { note: str(o.note) } : {}) };
      return { ok: true, value: Object.keys(value).length ? (value as HookEvents[P]["result"]) : null };
    }
    case "modelRequest": {
      // Numbers only, each in its range: a plugin tunes a request, it can't add fields of its own to it.
      const range = { temperature: [0, 2], top_p: [0, 1], max_tokens: [1, 32_768] } as const;
      if (typeof v !== "object" || Array.isArray(v)) return bad("{ temperature?, top_p?, max_tokens? }");
      const value: Record<string, number> = {};
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        if (x === undefined) continue;
        const r = (range as Record<string, readonly [number, number]>)[k];
        if (!r || typeof x !== "number" || !Number.isFinite(x) || x < r[0] || x > r[1] || (k === "max_tokens" && !Number.isInteger(x)))
          return bad("{ temperature?: 0-2, top_p?: 0-1, max_tokens?: a whole number up to 32768 }");
        value[k] = x;
      }
      return { ok: true, value: Object.keys(value).length ? (value as HookEvents[P]["result"]) : null };
    }
  }
  return bad("nothing");
}

/** Whether a plugin's hooks file defines this point (a cheap look before starting an engine for it). */
export const definesPoint = (source: string, point: HookPoint) => new RegExp(`\\b${point}\\b`).test(source);

/** Runs one hook point of one plugin; resolves with the raw answer, or rejects with why it failed. */
export async function runPluginHook(engine: ScriptEngine, source: string, point: HookPoint, event: unknown, signal: AbortSignal): Promise<unknown> {
  const vm: QuickJSContext = (await engine.get()).newContext();
  const runtime = vm.runtime;
  runtime.setMemoryLimit(HOOK_LIMITS.memoryBytes);
  runtime.setMaxStackSize(512 * 1024);
  const started = Date.now();
  runtime.setInterruptHandler(() => signal.aborted || Date.now() - started > HOOK_LIMITS.cpuMs);
  try {
    // The plugin's file, then a call of the point with the event (a JSON literal: no way to run anything else).
    const code = `${source}\n;(async () => typeof ${point} === "function" ? ${point}(${JSON.stringify(event)}) : undefined)()`;
    const r = vm.evalCode(code, "hooks.js");
    if (r.error) {
      const err = vm.dump(r.error);
      r.error.dispose();
      throw new Error(errorText(err));
    }
    const settled = vm.resolvePromise(r.value);
    r.value.dispose();
    runtime.executePendingJobs();
    const done = await Promise.race([settled, new Promise<"timeout">((res) => setTimeout(() => res("timeout"), HOOK_LIMITS.cpuMs * 2))]);
    if (done === "timeout") throw new Error("it didn't answer in time");
    if (done.error) {
      const err = vm.dump(done.error);
      done.error.dispose();
      const text = errorText(err);
      throw new Error(/interrupted/i.test(text) ? `it ran for more than ${HOOK_LIMITS.cpuMs} ms` : text);
    }
    const value: unknown = vm.dump(done.value);
    done.value.dispose();
    return value;
  } finally {
    try {
      if (vm.alive) vm.dispose();
    } catch {
      engine.drop();
    }
  }
}

/** "SyntaxError: …" for a named error, the message alone for a plain Error. */
function errorText(e: unknown): string {
  if (!e || typeof e !== "object") return String(e);
  const { name, message } = e as { name?: unknown; message?: unknown };
  return `${name && name !== "Error" ? `${String(name)}: ` : ""}${String(message ?? "error")}`;
}

/** One plugin's answer at a point, or the note to show when it failed. */
export type HookOutcome<P extends HookPoint> = { plugin: string; value: HookEvents[P]["result"] } | { plugin: string; error: string };

/** The approved plugins' hooks for a turn: each point runs every plugin that defines it, in order. */
export function pluginHooks(plugins: readonly PluginInfo[], engine: ScriptEngine | undefined) {
  const active = engine ? plugins.filter((p) => p.approved && p.hooks) : [];
  return {
    any: active.length > 0,
    async run<P extends HookPoint>(point: P, event: HookEvents[P]["event"], signal: AbortSignal): Promise<HookOutcome<P>[]> {
      const out: HookOutcome<P>[] = [];
      for (const p of active) {
        if (!definesPoint(p.hooks!, point)) continue;
        try {
          const r = readHookResult(point, await runPluginHook(engine!, p.hooks!, point, event, signal));
          if (!r.ok) out.push({ plugin: p.name, error: r.error });
          else if (r.value !== null) out.push({ plugin: p.name, value: r.value });
        } catch (e) {
          out.push({ plugin: p.name, error: `${point} failed: ${e instanceof Error ? e.message : String(e)}` });
        }
      }
      return out;
    },
  };
}
