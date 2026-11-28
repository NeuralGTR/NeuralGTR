/**
 * Custom agents for NeuralGTR Code (docs/product/desktop.md#custom-agents): Markdown files in `.neuralgtr/agents/` (the
 * project's) and `~/.neuralgtr/agents/` (yours), each an agent with its own instructions, model, permission rules, step
 * limit and mode: a main agent you pick for a session, a subagent the main agent starts with `task`, or both. The
 * built-ins (`explore`, `edit`, `plan`) work as before and a file of the same name changes them. Pure, so it is tested;
 * the desktop app only finds the files (desktop/src/code/skills.ts `listAgents`).
 *
 * Model variants (`model#deep`) live here too: named presets of a model's request settings, picked per session,
 * command or agent, and accepted anywhere the agent host takes a model id (so `ngtr --model x#deep` works).
 */

import { readStatements, type Statement } from "./policy";
import type { CommandRun } from "./protocol";

export type AgentMode = "main" | "subagent" | "both";
export type AgentSource = "built-in" | "project" | "user";

export interface AgentDef {
  name: string;
  description: string;
  source: AgentSource;
  mode: AgentMode;
  /** Its own instructions, added to the agent prompt (a main agent's) or the subagent prompt. */
  prompt: string;
  /** A model id, with a variant (`id#deep`) if wanted; unset: the session's. */
  model?: string;
  /** Its step limit per message (capped at MAX_AGENT_STEPS). */
  steps?: number;
  /** Permission rules in the rules vocabulary ("deny run_command", "allow command(npm test)", "deny task(*)"). */
  rules: string[];
  /** A subagent that edits in its own worktree (like the built-in `edit`), not one that only reads. */
  edit?: boolean;
}

/** A file the desktop app found: its name (from the file name), where it came from and its text. */
export interface AgentFile {
  name: string;
  source: "project" | "user";
  text: string;
}

export const MAX_AGENT_STEPS = 200;
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

export const BUILT_IN_AGENTS: AgentDef[] = [
  {
    name: "explore",
    description: "Reads the project and the web to answer a question or find code, and reports back. The default subagent.",
    source: "built-in",
    mode: "subagent",
    prompt: "",
    rules: [],
  },
  {
    name: "edit",
    description: "Makes a change in its own git worktree; its work comes back committed on a branch to review and merge.",
    source: "built-in",
    mode: "subagent",
    prompt: "",
    rules: [],
    edit: true,
  },
  {
    name: "plan",
    description: "Plan mode: reads only, then proposes a plan to approve. A plan.md file adds instructions, a model or rules to it.",
    source: "built-in",
    mode: "main",
    prompt: "",
    rules: [],
  },
];

/**
 * A small YAML subset for front matter: `key: value`, `key: [a, b]`, and a key followed by `- item` lines. Keys are
 * lowercased; values have their quotes taken off.
 */
export function readFrontMatter(text: string): { meta: Record<string, string | string[]>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text.replace(/^\uFEFF/, ""));
  if (!m) return { meta: {}, body: text.trim() };
  const unquote = (v: string) => v.trim().replace(/^(["'])(.*)\1$/, "$2");
  const meta: Record<string, string | string[]> = {};
  let key = "";
  for (const line of m[1].split(/\r?\n/)) {
    const item = /^\s*-\s+(.*)$/.exec(line);
    if (item && key) {
      const was = meta[key];
      meta[key] = [...(Array.isArray(was) ? was : was ? [was] : []), unquote(item[1])];
      continue;
    }
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (kv) {
      key = kv[1].toLowerCase();
      const v = kv[2].trim();
      meta[key] = /^\[.*\]$/.test(v) ? v.slice(1, -1).split(",").map(unquote).filter(Boolean) : unquote(v);
    } else if (key && /^\s+\S/.test(line) && typeof meta[key] === "string") meta[key] = `${meta[key]} ${line.trim()}`.trim();
  }
  return { meta, body: text.replace(/^\uFEFF/, "").slice(m[0].length).trim() };
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v.join(" ") : (v ?? "")).trim();
const yes = (v: string | string[] | undefined) => /^(true|yes|on)$/i.test(one(v));

/**
 * An agent file as an agent, or why it can't be one. Unset fields are left out, so a file named like a built-in only
 * changes what it sets. A project's file can't widen anything: its allow rules are dropped (a repository must never
 * grant itself permissions), only its deny rules apply.
 */
export function parseAgentFile(f: AgentFile): { agent: Partial<AgentDef> & Pick<AgentDef, "name" | "source"> } | { error: string } {
  const name = f.name.toLowerCase();
  if (!NAME.test(name)) return { error: `${f.name}: an agent's file name is its name, in lowercase letters, digits and dashes.` };
  const { meta, body } = readFrontMatter(f.text);
  const agent: Partial<AgentDef> & Pick<AgentDef, "name" | "source"> = { name, source: f.source };
  const description = one(meta.description);
  if (description) agent.description = description.slice(0, 400);
  if (body) agent.prompt = body.slice(0, 40_000);
  const mode = one(meta.mode).toLowerCase();
  if (mode) {
    const m = mode === "all" ? "both" : mode === "primary" ? "main" : mode;
    if (m !== "main" && m !== "subagent" && m !== "both") return { error: `${name}: mode must be main, subagent or both (not "${mode}").` };
    agent.mode = m;
  }
  const model = one(meta.model);
  if (model) agent.model = model.slice(0, 200);
  const steps = one(meta.steps || meta.maxsteps || meta["max-steps"]);
  if (steps) {
    const n = Number(steps);
    if (!Number.isInteger(n) || n < 1) return { error: `${name}: steps must be a whole number of at least 1.` };
    agent.steps = Math.min(n, MAX_AGENT_STEPS);
  }
  if (meta.edit !== undefined) agent.edit = yes(meta.edit);
  const rules = (Array.isArray(meta.rules) ? meta.rules : one(meta.rules) ? one(meta.rules).split(/\s*;\s*/) : []).map((r) => r.trim().replace(/\s+/g, " ")).filter(Boolean);
  for (const r of rules) if (!readStatements([r]).length && !taskStatement(r)) return { error: `${name}: "${r}" isn't a rule. Write allow or deny and a tool name, command(...) or task(...).` };
  if (rules.length) agent.rules = (f.source === "project" ? rules.filter((r) => r.startsWith("deny ")) : rules).slice(0, 100);
  return { agent };
}

/**
 * Every agent: the built-ins changed by files of the same name, then the files' own agents (a project's file wins over
 * yours of the same name). A file's own agent needs a description, so the main agent knows when to start it. Problems
 * are returned with the list, never thrown: one broken file doesn't take the others away.
 */
export function resolveAgents(files: readonly AgentFile[]): { agents: AgentDef[]; errors: string[] } {
  const errors: string[] = [];
  const byName = new Map<string, Partial<AgentDef> & Pick<AgentDef, "name" | "source">>();
  // Yours first, so a project's file of the same name replaces it.
  for (const f of [...files].sort((a, b) => (a.source === b.source ? 0 : a.source === "user" ? -1 : 1))) {
    const r = parseAgentFile(f);
    if ("error" in r) errors.push(r.error);
    else byName.set(r.agent.name, r.agent);
  }
  const agents: AgentDef[] = BUILT_IN_AGENTS.map((b) => {
    const f = byName.get(b.name);
    byName.delete(b.name);
    // The built-ins keep their mode: `plan` is plan mode, `explore` and `edit` are subagents.
    return f ? { ...b, ...f, mode: b.mode, edit: b.edit, prompt: f.prompt ?? b.prompt, rules: f.rules ?? b.rules } : b;
  });
  for (const f of byName.values()) {
    if (!f.description) {
      errors.push(`${f.name}: add a description, so the agent knows when to use it.`);
      continue;
    }
    agents.push({ mode: "both", prompt: "", rules: [], ...f, description: f.description });
  }
  return { agents, errors };
}

export const subagents = (agents: readonly AgentDef[]) => agents.filter((a) => a.mode !== "main");
/** The agents a session can run as: the files' main agents (`plan` is picked with plan mode, not here). */
export const mainAgents = (agents: readonly AgentDef[]) => agents.filter((a) => a.mode !== "subagent" && a.name !== "plan");

/** "allow task(explore)" / "deny task(*)": which subagents may be started, or null when it isn't such a rule. */
export function taskStatement(text: string): { effect: "allow" | "deny"; pattern: string } | null {
  const m = /^(allow|deny) task\(([\w*-]{1,64})\)$/.exec(text.trim().replace(/\s+/g, " "));
  return m ? { effect: m[1] as "allow" | "deny", pattern: m[2] } : null;
}

const wildcard = (pattern: string, name: string) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`).test(name);

/**
 * Whether a subagent may be started, from rules read in order (the project's, yours, the running agent's, the team's):
 * the last `task(...)` rule that matches decides; without one it may.
 */
export function taskAllowed(rules: readonly string[], agent: string): boolean {
  const last = rules.map(taskStatement).findLast((s) => s && wildcard(s.pattern, agent));
  return last?.effect !== "deny";
}

/** An agent's rules that aren't `task(...)` rules, read (for the permission rules list). */
export const agentStatements = (a: AgentDef | undefined): Statement[] => (a ? readStatements(a.rules) : []);

/** The agents block of the main agent's prompt: the subagents it may start, by name and description. */
export function subagentLines(list: readonly Pick<AgentDef, "name" | "description" | "edit">[]): string[] {
  if (!list.length) return [];
  return [
    "",
    "Subagents you can start with task (set agent to its name; without one, explore reads and edit: true edits):",
    ...list.map((a) => `- ${a.name}${a.edit ? " (edits in its own worktree)" : ""}: ${a.description}`),
  ];
}

/** A command's `run` from a client, checked where it enters (session.send): unknown fields and bad values are dropped. */
export function commandRun(raw: unknown): CommandRun | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const out: CommandRun = {};
  if (typeof r.agent === "string" && NAME.test(r.agent)) out.agent = r.agent;
  if (typeof r.model === "string" && r.model.trim() && r.model.length <= 200) out.model = r.model.trim();
  if (r.subagent === true) out.subagent = true;
  return Object.keys(out).length ? out : undefined;
}

// ---- model variants ----

/** The built-in variants: request fields laid over the model's own options. */
export const MODEL_VARIANTS: Record<string, { label: string; hint: string; fields: Record<string, unknown> }> = {
  fast: { label: "Fast", hint: "Low reasoning effort, shorter replies", fields: { reasoning_effort: "low", max_tokens: 4096 } },
  deep: { label: "Deep", hint: "High reasoning effort, longer replies", fields: { reasoning_effort: "high", max_tokens: 32_768 } },
};

/** "model#deep" as its model and variant (no `#`: no variant). */
export function splitModel(id: string): { model: string; variant?: string } {
  const at = id.lastIndexOf("#");
  if (at <= 0) return { model: id };
  return { model: id.slice(0, at), variant: id.slice(at + 1).toLowerCase() };
}

/** A variant's request fields, or why there's no such variant. */
export function variantFields(variant: string | undefined): Record<string, unknown> | { error: string } {
  if (!variant) return {};
  const v = MODEL_VARIANTS[variant];
  return v ? v.fields : { error: `There is no model variant "${variant}". Variants: ${Object.keys(MODEL_VARIANTS).join(", ")}.` };
}
