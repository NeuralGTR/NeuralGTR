/**
 * Permission rules (docs/product/desktop.md#permission-rules): one vocabulary for a project's saved approvals, your own
 * rules for every project and a team's managed policy. A rule is "allow" or "deny" and a target: a tool name pattern
 * (`delete_file`, `mcp__github__*`, `browser_*`) or `command(<command rule>)` for the commands the agent runs.
 *
 * The rules form one list in this order: the project's, then yours, then the team's. The last rule that matches a call
 * decides it, so yours win over the project's and the team's over both. An allow skips the question (except for the
 * calls asked every time: commits, merges, computer access); a deny refuses the call in every mode, and a deny on a
 * tool name hides that tool from the model. Without a matching rule the permission mode decides.
 *
 * The desktop main process checks the team's rules again on every call (desktop/src/managed-policy.ts, the twin of
 * this file's matching; both are tested on the same cases).
 */

import { isComputerTool } from "@/lib/desktop/computer";
import type { ManagedPolicy } from "@/lib/managed-policy";
import { isWebTool } from "@/lib/tools/web-tools";

import { TEAM_TOOLS, cleanRule, ruleMatches, toolKind } from "./tools";

export type Effect = "allow" | "deny";
export type Layer = "project" | "user" | "team";

export interface Statement {
  effect: Effect;
  /** A tool name pattern (`*` wildcards) or `command(<command rule>)`. */
  target: string;
}

export interface PlacedStatement extends Statement {
  layer: Layer;
}

/** Tools whose `command` argument `command(...)` rules look at. */
const COMMAND_TOOLS = new Set(["run_command", "start_background", "run_terminal"]);
const CHAINING = /[;&|`$<>(){}\n]/;
const TOOL_PATTERN = /^[\w*-]{1,100}$/;

const wildcard = (pattern: string, name: string) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`).test(name);
const commandOf = (target: string) => /^command\((.+)\)$/.exec(target)?.[1] ?? null;

/** "deny command(git push *)" or "allow mcp__docs__*" as a rule, or null when it isn't one. */
export function parseStatement(text: string): Statement | null {
  const m = /^(allow|deny) (.+)$/.exec(text.trim().replace(/\s+/g, " "));
  if (!m) return null;
  const effect = m[1] as Effect;
  const command = commandOf(m[2]);
  if (command !== null) {
    const rule = command.trim();
    // An allow rule never covers every command (a lone `*`) or a rule with chaining characters; a deny rule may be `*`.
    if (CHAINING.test(rule) || (rule === "*" && effect === "allow")) return null;
    return { effect, target: `command(${rule})` };
  }
  return TOOL_PATTERN.test(m[2]) ? { effect, target: m[2] } : null;
}

export const formatStatement = (s: Statement) => `${s.effect} ${s.target}`;

/** Whether a word names a tool rather than a program: one of Code's tools, an MCP, browser or computer tool, or a pattern over them. */
const isToolName = (t: string) =>
  toolKind(t) !== null || isComputerTool(t) || isWebTool(t) || TEAM_TOOLS.has(t) || t === "run_python" || /^(mcp__|browser_|user_browser_)/.test(t) || t.includes("*");

/**
 * A rule's target as the user typed it, cleaned, or null when it can't be one. `command(...)` and tool names are taken
 * as written; anything else is a command (`npm test` → `command(npm test)`), so a program named like a tool (`grep`)
 * is written `command(grep)`.
 */
export function cleanTarget(text: string): string | null {
  const t = text.trim().replace(/\s+/g, " ");
  const command = commandOf(t);
  if (command !== null) {
    const rule = cleanRule(command);
    return rule ? `command(${rule})` : null;
  }
  // A lone `*` (every tool) is what the permission modes are for; a team can still write it in its policy file.
  if (t.replace(/\*/g, "") === "") return null;
  if (TOOL_PATTERN.test(t) && isToolName(t)) return t;
  const rule = cleanRule(t);
  return rule ? `command(${rule})` : null;
}

/** The simple commands in a shell line: chains, pipes and substitutions split, leading `VAR=value` settings skipped. */
function commandParts(command: string): string[] {
  const parts = command
    .split(/;|&&|\|\||\||&|\n|`|\$\(|\)|\(/)
    .map((p) => p.trim().replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)+/, ""))
    .filter(Boolean);
  return parts.length ? parts : [""];
}

/**
 * Whether a rule applies to a call. A deny command rule matches any part of the command (also inside `&&`, pipes and
 * `$(…)`); an allow one only a simple command it covers whole, so it never lets a chained command through.
 */
export function statementMatches(s: Statement, name: string, args: Record<string, unknown>): boolean {
  const command = commandOf(s.target);
  if (command === null) return wildcard(s.target, name);
  if (!COMMAND_TOOLS.has(name)) return false;
  const line = String(args.command ?? "");
  if (s.effect === "deny") return commandParts(line).some((p) => command === "*" || ruleMatches(command, p));
  return !CHAINING.test(line.trim()) && ruleMatches(command, line);
}

/** The rule that decides a call: the last one in the list that matches it, or null when none does. */
export const decide = (rules: readonly PlacedStatement[], name: string, args: Record<string, unknown>): PlacedStatement | null =>
  rules.findLast((s) => statementMatches(s, name, args)) ?? null;

/**
 * Whether a tool is turned off whatever its arguments: the last rule that could apply to it is a deny on its name.
 * A later `command(...)` allow for a command tool keeps the tool offered (that rule decides per call).
 */
export function hiddenBy(rules: readonly PlacedStatement[], name: string): PlacedStatement | null {
  const last = rules.findLast((s) => (commandOf(s.target) === null ? wildcard(s.target, name) : COMMAND_TOOLS.has(name)));
  return last?.effect === "deny" && commandOf(last.target) === null ? last : null;
}

/** What the model is told when a deny rule refuses its call. */
export function refusalText(s: PlacedStatement, name: string): string {
  const command = commandOf(s.target) !== null;
  const why =
    s.layer === "team"
      ? `your organization's policy ${command ? "blocks this command" : `turns off ${name}`}`
      : `the user's ${s.layer === "project" ? "rules for this project" : "own permission rules"} ${command ? "block this command" : `turn off ${name}`}`;
  return `Not run: ${why} (rule "${formatStatement(s)}"). Do it another way, or ask the user.`;
}

/** A team policy as rules, in order: its command allows, command denies, tool denies, then its `rules`. */
export function teamStatements(policy: ManagedPolicy | null): Statement[] {
  if (!policy) return [];
  return [
    ...policy.commands.allow.map((r): Statement => ({ effect: "allow", target: `command(${r})` })),
    ...policy.commands.deny.map((r): Statement => ({ effect: "deny", target: `command(${r})` })),
    ...policy.tools.deny.map((t): Statement => ({ effect: "deny", target: t })),
    ...policy.rules.flatMap((r) => parseStatement(r) ?? []),
  ];
}

/** Rules kept as text ("allow command(npm test)"), read; ones that don't parse are left out. */
export const readStatements = (texts: readonly string[]): Statement[] => texts.flatMap((t) => parseStatement(t) ?? []);

/** The one list, in the order it is read: project, then the user's own, then the team's. */
export function policyList(layers: { project: readonly Statement[]; user: readonly Statement[]; team: readonly Statement[] }): PlacedStatement[] {
  return (["project", "user", "team"] as const).flatMap((layer) => layers[layer].map((s) => ({ ...s, layer })));
}

/**
 * Old saved approvals (two lists per project) as rules: the allow list first, so its deny list still wins as it did.
 * An allow entry starting with `mcp__` was a tool ("Always" on an MCP tool); the rest are commands.
 */
export function fromLegacy(allow: readonly string[], deny: readonly string[]): Statement[] {
  return [
    ...allow.map((r): Statement => ({ effect: "allow", target: r.startsWith("mcp__") ? r : `command(${r})` })),
    ...deny.map((r): Statement => ({ effect: "deny", target: `command(${r})` })),
  ];
}
