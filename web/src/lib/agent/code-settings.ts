/**
 * NeuralGTR Code's settings (Settings → Code, docs/product/code.md#settings): defaults for new sessions and
 * how the agent works. Kept in this app's storage, like the turned-off skills (lib/agent/skill-settings.ts), and
 * synced with the account except what decides what runs without asking (lib/sync/preferences.ts). Read fresh when a session starts or a message is sent, so changes apply to the
 * next message. Nothing here can loosen the sandbox or the computer-access question: those stay in the desktop app.
 */

import { DEFAULT_ATTENTION, type AttentionSettings } from "./attention";
import type { UsageLimits } from "./limits";
import { DEFAULT_TREE_LIMITS, TREE_LIMIT_RANGE, type TreeLimits } from "./subagent-tree";
import { tidyRules } from "./project-rules";
import type { Mode } from "./tools";

/**
 * Which set of defaults saved settings were made with. Every save stores all the fields, so a default that changes would
 * never reach someone who once changed anything: settings saved before `DEFAULTS` take the new one for the fields that
 * changed, once, and what the user picks after that is kept. 2: Code mode is on (2026-12-21).
 */
const DEFAULTS = 2;

export interface CodeSettings {
  /** The `DEFAULTS` these were saved with. */
  defaults: number;
  /** The permission mode a new session starts in. */
  defaultMode: Exclude<Mode, "plan"> | "plan";
  /** Computer access (terminal and files outside the project, asked about every time) in new sessions. */
  computer: boolean;
  /** Steps (model calls) per message before it stops and waits; a subagent's own limit. */
  maxSteps: number;
  subagentSteps: number;
  /** The `task` tool: read-only subagents that explore in parallel. */
  subagents: boolean;
  /** How deep subagents may nest, how many may start and the tokens they may use together, per message (docs/product/code.md#subagents-of-subagents). */
  subagentTree: TreeLimits;
  /**
   * Sessions that work together (docs/product/code.md#sessions-that-work-together): the project board, messages
   * between sessions, and helper sessions a lead starts.
   */
  team: boolean;
  /** web_search and fetch_url in Code. */
  web: boolean;
  /** The agent's browser for the user's dev server (docs/product/code.md#the-agent-browser), in the desktop app. */
  browser: boolean;
  /** A checkpoint of the project before each message, so it can be rewound. */
  checkpoints: boolean;
  /** Add a subfolder's AGENTS.md to tool results the first time the agent works below it. */
  nestedInstructions: boolean;
  /** The project map in the prompt (docs/product/code.md#project-map): the main files and their declarations. */
  projectMap: boolean;
  /** Run hooks (docs/product/code.md#hooks): yours, and a project's once you approved them. */
  hooks: boolean;
  /** Run the project's formatter (Prettier, Ruff, gofmt, rustfmt) on files the agent writes, where the project uses one. */
  format: boolean;
  /** After an edit, the project's language server checks the file and its errors go into the tool result (docs/product/code.md#diagnostics-after-edits). */
  diagnostics: boolean;
  /** Offer tools from MCP servers (docs/product/code.md#mcp-servers): yours, and a project's once you approved them. */
  mcp: boolean;
  /** With Code mode on, the MCP servers whose tools are still sent as tools; the others are reached from run_script (docs/product/code.md#mcp-tools-in-code-mode). */
  mcpDirect: string[];
  /** Code mode (docs/product/code.md#code-mode): the run_script tool, a short script that calls several tools in one step. On by default. */
  codeMode: boolean;
  /**
   * Cache warming (docs/product/code.md#cache-warming): a keep-alive request just before the provider's prompt cache
   * runs out, for up to 30 minutes after the last request. It costs a cache read each time; off by default.
   */
  cacheWarming: boolean;
  /** Your instructions for every project, sent after the project's AGENTS.md. */
  instructions: string;
  /** Caps on tokens per turn and tokens and dollars per session (docs/product/code.md#usage-limits); 0 is no cap. */
  limits: UsageLimits;
  /** Your own permission rules for every project ("allow …" / "deny …"), between the project's and the team's (docs/product/code.md#permission-rules). */
  rules: string[];
  /** A sound and a system notification when a session needs your answer or finishes, while you look elsewhere (docs/product/code.md#attention). */
  attention: AttentionSettings;
}

export const DEFAULT_CODE_SETTINGS: CodeSettings = {
  defaults: DEFAULTS,
  defaultMode: "ask",
  computer: true,
  maxSteps: 60,
  subagentSteps: 30,
  subagents: true,
  subagentTree: DEFAULT_TREE_LIMITS,
  team: true,
  web: true,
  browser: true,
  checkpoints: true,
  nestedInstructions: true,
  projectMap: true,
  hooks: true,
  format: true,
  diagnostics: true,
  mcp: true,
  mcpDirect: [],
  codeMode: true,
  cacheWarming: false,
  instructions: "",
  limits: { turnTokens: 0, sessionTokens: 0, sessionCost: 0 },
  rules: [],
  attention: DEFAULT_ATTENTION,
};

export const STEP_LIMITS = { min: 5, max: 300 } as const;

const KEY = "neuralgtr.code.settings";
const MODES = new Set(["ask", "auto-edit", "full-auto", "plan"]);
const listeners = new Set<() => void>();
let cache: { raw: string | null; value: CodeSettings } | null = null;

/** A cap from storage: a whole number of tokens or a dollar amount (cents), never negative; anything else is no cap. */
const cap = (v: unknown, cents = false) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return cents ? Math.round(n * 100) / 100 : Math.round(n);
};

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
  if (!(Number(v.defaults) >= 2)) delete v.codeMode;
  const bool = (k: keyof CodeSettings) => (typeof v[k] === "boolean" ? (v[k] as boolean) : (d[k] as boolean));
  return {
    defaults: DEFAULTS,
    defaultMode: MODES.has(String(v.defaultMode)) ? (v.defaultMode as CodeSettings["defaultMode"]) : d.defaultMode,
    computer: bool("computer"),
    maxSteps: steps(v.maxSteps, d.maxSteps),
    subagentSteps: steps(v.subagentSteps, d.subagentSteps),
    subagents: bool("subagents"),
    subagentTree: (() => {
      const t = v.subagentTree && typeof v.subagentTree === "object" ? (v.subagentTree as Record<string, unknown>) : {};
      const within = (x: unknown, r: { min: number; max: number }, fallback: number) => (typeof x === "number" && Number.isFinite(x) ? Math.max(r.min, Math.min(r.max, Math.round(x))) : fallback);
      return { depth: within(t.depth, TREE_LIMIT_RANGE.depth, d.subagentTree.depth), total: within(t.total, TREE_LIMIT_RANGE.total, d.subagentTree.total), tokens: cap(t.tokens) };
    })(),
    team: bool("team"),
    web: bool("web"),
    browser: bool("browser"),
    checkpoints: bool("checkpoints"),
    nestedInstructions: bool("nestedInstructions"),
    projectMap: bool("projectMap"),
    hooks: bool("hooks"),
    format: bool("format"),
    diagnostics: bool("diagnostics"),
    mcp: bool("mcp"),
    mcpDirect: Array.isArray(v.mcpDirect) ? [...new Set(v.mcpDirect.filter((n): n is string => typeof n === "string").map((n) => n.trim()).filter((n) => n && n.length <= 64))].slice(0, 50) : d.mcpDirect,
    codeMode: bool("codeMode"),
    cacheWarming: bool("cacheWarming"),
    instructions: typeof v.instructions === "string" ? v.instructions.slice(0, 20_000) : d.instructions,
    limits: (() => {
      const l = v.limits && typeof v.limits === "object" ? (v.limits as Record<string, unknown>) : {};
      return { turnTokens: cap(l.turnTokens), sessionTokens: cap(l.sessionTokens), sessionCost: cap(l.sessionCost, true) };
    })(),
    attention: (() => {
      const a = v.attention && typeof v.attention === "object" ? (v.attention as Record<string, unknown>) : {};
      return { sound: typeof a.sound === "boolean" ? a.sound : DEFAULT_ATTENTION.sound, notify: typeof a.notify === "boolean" ? a.notify : DEFAULT_ATTENTION.notify };
    })(),
    rules: Array.isArray(v.rules) ? tidyRules(v.rules.filter((r): r is string => typeof r === "string")) : [],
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
