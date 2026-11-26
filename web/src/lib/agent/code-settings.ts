/**
 * NeuralGTR Code's settings (Settings → Code, docs/product/desktop.md#settings): defaults for new sessions and
 * how the agent works. Kept in this app's storage on this device, like the turned-off skills
 * (lib/agent/skill-settings.ts). Read fresh when a session starts or a message is sent, so changes apply to the
 * next message. Nothing here can loosen the sandbox or the computer-access question: those stay in the desktop app.
 */

import type { Mode } from "./tools";

export interface CodeSettings {
  /** The permission mode a new session starts in. */
  defaultMode: Exclude<Mode, "plan"> | "plan";
  /** Computer access (terminal and files outside the project, asked about every time) in new sessions. */
  computer: boolean;
  /** Steps (model calls) per message before it stops and waits; a subagent's own limit. */
  maxSteps: number;
  subagentSteps: number;
  /** The `task` tool: read-only subagents that explore in parallel. */
  subagents: boolean;
  /**
   * Sessions that work together (docs/product/desktop.md#sessions-that-work-together): the project board, messages
   * between sessions, and helper sessions a lead starts.
   */
  team: boolean;
  /** web_search and fetch_url in Code. */
  web: boolean;
  /** The agent's browser for the user's dev server (docs/product/desktop.md#the-agent-browser), in the desktop app. */
  browser: boolean;
  /** A checkpoint of the project before each message, so it can be rewound. */
  checkpoints: boolean;
  /** Add a subfolder's AGENTS.md to tool results the first time the agent works below it. */
  nestedInstructions: boolean;
  /** Run hooks (docs/product/desktop.md#hooks): yours, and a project's once you approved them. */
  hooks: boolean;
  /** Run the project's formatter (Prettier, Ruff, gofmt, rustfmt) on files the agent writes, where the project uses one. */
  format: boolean;
  /** After an edit, the project's language server checks the file and its errors go into the tool result (docs/product/desktop.md#diagnostics-after-edits). */
  diagnostics: boolean;
  /** Offer tools from MCP servers (docs/product/desktop.md#mcp-servers): yours, and a project's once you approved them. */
  mcp: boolean;
  /** Code mode (docs/product/desktop.md#code-mode): the run_script tool, a short script that calls several tools in one step. Off by default. */
  codeMode: boolean;
  /** Your instructions for every project, sent after the project's AGENTS.md. */
  instructions: string;
}

export const DEFAULT_CODE_SETTINGS: CodeSettings = {
  defaultMode: "ask",
  computer: true,
  maxSteps: 60,
  subagentSteps: 30,
  subagents: true,
  team: true,
  web: true,
  browser: true,
  checkpoints: true,
  nestedInstructions: true,
  hooks: true,
  format: true,
  diagnostics: true,
  mcp: true,
  codeMode: false,
  instructions: "",
};

export const STEP_LIMITS = { min: 5, max: 300 } as const;

const KEY = "neuralgtr.code.settings";
const MODES = new Set(["ask", "auto-edit", "full-auto", "plan"]);
const listeners = new Set<() => void>();
let cache: { raw: string | null; value: CodeSettings } | null = null;

const steps = (v: unknown, fallback: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(STEP_LIMITS.min, Math.min(STEP_LIMITS.max, n)) : fallback;
};

/** Settings from storage, each field checked; anything missing or wrong falls back to the default. */
export function parseCodeSettings(raw: string | null): CodeSettings {
  let v: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(raw ?? "{}") as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) v = parsed as Record<string, unknown>;
  } catch {
    // defaults
  }
  const d = DEFAULT_CODE_SETTINGS;
  const bool = (k: keyof CodeSettings) => (typeof v[k] === "boolean" ? (v[k] as boolean) : (d[k] as boolean));
  return {
    defaultMode: MODES.has(String(v.defaultMode)) ? (v.defaultMode as CodeSettings["defaultMode"]) : d.defaultMode,
    computer: bool("computer"),
    maxSteps: steps(v.maxSteps, d.maxSteps),
    subagentSteps: steps(v.subagentSteps, d.subagentSteps),
    subagents: bool("subagents"),
    team: bool("team"),
    web: bool("web"),
    browser: bool("browser"),
    checkpoints: bool("checkpoints"),
    nestedInstructions: bool("nestedInstructions"),
    hooks: bool("hooks"),
    format: bool("format"),
    diagnostics: bool("diagnostics"),
    mcp: bool("mcp"),
    codeMode: bool("codeMode"),
    instructions: typeof v.instructions === "string" ? v.instructions.slice(0, 20_000) : d.instructions,
  };
}

export function codeSettings(): CodeSettings {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    // defaults
  }
  if (!cache || cache.raw !== raw) cache = { raw, value: parseCodeSettings(raw) };
  return cache.value;
}

export function setCodeSettings(change: Partial<CodeSettings>): void {
  const next = parseCodeSettings(JSON.stringify({ ...codeSettings(), ...change }));
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // not saved
  }
  listeners.forEach((fn) => fn());
}

export function resetCodeSettings(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // nothing stored
  }
  listeners.forEach((fn) => fn());
}

export function onCodeSettings(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
