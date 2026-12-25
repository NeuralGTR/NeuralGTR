/**
 * Permission rules (docs/product/code.md#permission-rules): one vocabulary for a project's saved approvals, your own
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

import { type Dialect, judgeCommand, shellDialect } from "./shell-parse";
import { TEAM_TOOLS, cleanRule, toolKind } from "./tools";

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

/** The shell the agent's commands run in (cmd.exe on Windows, bash or zsh elsewhere). */
const platform = (globalThis as { process?: { platform?: string } }).process?.platform;
const dialect = (): Dialect => shellDialect(platform);

/**
 * Whether a tool-name rule applies to a call. `command(...)` rules are judged over the whole command line by
 * `decide` (lib/agent/shell-parse.ts), since one rule's match depends on the other commands in the line.
 */
const nameMatches = (s: Statement, name: string) => commandOf(s.target) === null && wildcard(s.target, name);

/** What a tool can do too: a rule that denies the other denies it as well. A script in a page clicks and types. */
const DOES_TOO: Readonly<Record<string, readonly string[]>> = { browser_eval: ["browser_click", "browser_type"] };

/** The place of the last tool-name rule that applies to a tool, or -1: its own, or a later deny on what it can do too. */
const lastByName = (rules: readonly PlacedStatement[], name: string): number =>
  Math.max(
    rules.findLastIndex((s) => nameMatches(s, name)),
    ...(DOES_TOO[name] ?? []).map((other) => {
      const at = rules.findLastIndex((s) => nameMatches(s, other));
      return at >= 0 && rules[at].effect === "deny" ? at : -1;
    }),
  );

export interface Decision extends PlacedStatement {
  /** Why the command couldn't be read for sure, when that is why a deny rule refuses it. */
  unreadable?: string;
}

/**
 * The rule that decides a call, or null when none does. Tool-name rules: the last one that matches. For a command
 * tool, its `command(...)` rules too, over the parsed line (shell-parse.ts `judgeCommand`): a deny rule matches any
 * command in it (inside `&&`, pipes, `$(…)`, `bash -c`, `sudo`…); an allow rule must cover every command in it; a line
 * the parser can't read is refused when any deny command rule is in force, and no allow rule covers it. Between a
 * tool-name rule and the command judgement, the later rule in the list wins.
 */
export function decide(rules: readonly PlacedStatement[], name: string, args: Record<string, unknown>): Decision | null {
  const byName = lastByName(rules, name);
  if (!COMMAND_TOOLS.has(name)) return byName >= 0 ? rules[byName] : null;
  const commandRules = rules.flatMap((s, index) => {
    const rule = commandOf(s.target);
    return rule === null ? [] : [{ effect: s.effect, rule, index }];
  });
  const j = judgeCommand(String(args.command ?? ""), dialect(), commandRules);
  const byCommand = j.verdict === "none" ? -1 : commandRules[j.rule].index;
  if (byName > byCommand) return rules[byName];
  if (byCommand < 0) return null;
  return j.verdict === "deny" && j.unreadable ? { ...rules[byCommand], unreadable: j.unreadable } : rules[byCommand];
}

/**
 * Whether a tool is turned off whatever its arguments: the last rule that could apply to it is a deny on its name.
 * A later `command(...)` allow for a command tool keeps the tool offered (that rule decides per call).
 */
export function hiddenBy(rules: readonly PlacedStatement[], name: string): PlacedStatement | null {
  const last = COMMAND_TOOLS.has(name) ? rules.findLast((s) => commandOf(s.target) !== null || nameMatches(s, name)) : rules[lastByName(rules, name)];
  return last?.effect === "deny" && commandOf(last.target) === null ? last : null;
}

/** What the model is told when a deny rule refuses its call. */
export function refusalText(s: Decision, name: string): string {
  const command = commandOf(s.target) !== null;
  if (s.unreadable) {
    const whose = s.layer === "team" ? "your organization's" : s.layer === "project" ? "this project's" : "the user's own";
    return `Not run: this command can't be checked against ${whose} deny rules because ${s.unreadable} (rule "${formatStatement(s)}" may apply). Run it as plain commands, or ask the user.`;
  }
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

/** The rules with one more at the end, or null when what was typed can't be one. One that is there already moves. */
export function withRule(rules: readonly string[], effect: Effect, typed: string): string[] | null {
  const target = cleanTarget(typed);
  if (!target) return null;
  const rule = formatStatement({ effect, target });
  return [...rules.filter((r) => r !== rule), rule];
}

/** Rules kept as text ("allow command(npm test)"), read; ones that don't parse are left out. */
export const readStatements = (texts: readonly string[]): Statement[] => texts.flatMap((t) => parseStatement(t) ?? []);

/** Whose rules count in a project: a worktree has its project's. */
export const rulesOwner = (p: { id: string; worktreeOf?: string }): string => p.worktreeOf ?? p.id;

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
