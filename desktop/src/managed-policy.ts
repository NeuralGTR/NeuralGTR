/**
 * Managed policy for teams (docs/product/desktop.md#managed-policy): a JSON file an admin puts at a system path, which
 * fixes command rules, permission modes, the sandbox, tools and providers on every machine. Users can't loosen it:
 * it lives where only an admin can write, the app never writes it, and its rules are added to the user's own (deny
 * wins over any allow; an allowed mode list hides the rest).
 *
 * Read here, in plain Node (the main process and `ngtr` both use it), and enforced where the work happens: project
 * tool calls (run-tool.ts), MCP and computer-access calls and the sandbox switch (code/host.ts). The parsed policy is
 * also handed on: to the agent host (modes and rules, for the agent's own messages), to the bundled server
 * (`NEURALGTR_MANAGED_POLICY`, which drops providers it doesn't allow) and to the page (to show what is locked).
 *
 * A file that exists but can't be read or parsed fails closed: every tool and every external provider is refused
 * until the admin fixes it, and the app says so.
 */

import { readFileSync, statSync } from "node:fs";
import path from "node:path";

export const MODES = ["ask", "auto-edit", "full-auto", "plan"] as const;
export type Mode = (typeof MODES)[number];

export interface ManagedPolicy {
  /** Command rules (the same format as saved approvals): `deny` is never run, `allow` runs without asking in Ask mode. */
  commands: { allow: string[]; deny: string[] };
  /** The permission modes users may pick; null is all of them. */
  modes: Mode[] | null;
  /** "required": every project's commands run in the sandbox, and it can't be turned off. */
  sandbox: "required" | null;
  /** Tool names never offered or run (`*` wildcards: `browser_*`, `mcp__*`, `*`). */
  tools: { deny: string[] };
  /** Bring-your-own-model limits: provider kinds allowed (null: all), and for custom endpoints the origins allowed (null: any). */
  providers: { allow: string[] | null; endpoints: string[] | null };
  /** The problem with the file, when it couldn't be used (the policy is then the locked one). */
  error?: string;
}

/** What a broken policy file means: nothing runs and no external provider is used, until the admin fixes it. */
export const LOCKED: Omit<ManagedPolicy, "error"> = {
  commands: { allow: [], deny: ["*"] },
  modes: ["plan"],
  sandbox: "required",
  tools: { deny: ["*"] },
  providers: { allow: [], endpoints: [] },
};

/** Where the admin puts the file: a folder only an administrator can write. */
export function policyPath(): string {
  const platform = process.platform;
  if (platform === "darwin") return "/Library/Application Support/NeuralGTR/managed-policy.json";
  if (platform === "win32") return path.win32.join(process.env.ProgramData || "C:\\ProgramData", "NeuralGTR", "managed-policy.json");
  return "/etc/neuralgtr/managed-policy.json";
}

class PolicyError extends Error {}

const strings = (v: unknown, what: string, ok: (s: string) => boolean): string[] => {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > 500) throw new PolicyError(`${what} must be a list.`);
  return v.map((x) => {
    const s = typeof x === "string" ? x.trim().replace(/\s+/g, " ") : "";
    if (!s || s.length > 200 || !ok(s)) throw new PolicyError(`${what}: "${String(x).slice(0, 60)}" isn't valid.`);
    return s;
  });
};

const section = (v: unknown, what: string): Record<string, unknown> => {
  if (v === undefined) return {};
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new PolicyError(`${what} must be an object.`);
  return v as Record<string, unknown>;
};

/** A policy file's text, checked; throws naming the first problem (a half-read policy would be looser than meant). */
export function parsePolicy(text: string): ManagedPolicy {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new PolicyError("managed-policy.json is not valid JSON.");
  }
  const o = section(v, "The policy");
  const known = new Set(["version", "commands", "modes", "sandbox", "tools", "providers"]);
  const unknown = Object.keys(o).find((k) => !known.has(k));
  // An unknown key is likely a rule this version doesn't know: refusing it beats silently not enforcing it.
  if (unknown) throw new PolicyError(`Unknown setting "${unknown}".`);
  if (o.version !== undefined && o.version !== 1) throw new PolicyError("version must be 1.");
  const commands = section(o.commands, "commands");
  // Allow rules never chain or redirect (like saved approvals); deny rules may be a lone `*` (no commands at all).
  const allow = strings(commands.allow, "commands.allow", (s) => !/[;&|`$<>(){}\n]/.test(s) && s !== "*");
  const deny = strings(commands.deny, "commands.deny", (s) => !/[;&|`$<>(){}\n]/.test(s));
  let modes: Mode[] | null = null;
  if (o.modes !== undefined) {
    modes = strings(o.modes, "modes", (s) => (MODES as readonly string[]).includes(s)) as Mode[];
    if (!modes.length) throw new PolicyError("modes can't be empty.");
  }
  if (o.sandbox !== undefined && o.sandbox !== "required" && o.sandbox !== "optional") throw new PolicyError('sandbox must be "required" or "optional".');
  const tools = section(o.tools, "tools");
  const providers = section(o.providers, "providers");
  const endpoints =
    providers.endpoints === undefined
      ? null
      : strings(providers.endpoints, "providers.endpoints", (s) => {
          try {
            const u = new URL(s);
            return u.protocol === "https:" || u.protocol === "http:";
          } catch {
            return false;
          }
        }).map((s) => new URL(s).origin);
  return {
    commands: { allow, deny },
    modes,
    sandbox: o.sandbox === "required" ? "required" : null,
    tools: { deny: strings(tools.deny, "tools.deny", (s) => /^[\w*-]{1,100}$/.test(s)) },
    providers: {
      allow: providers.allow === undefined ? null : strings(providers.allow, "providers.allow", (s) => /^[a-z-]{1,40}$/.test(s)),
      endpoints,
    },
  };
}

let cache: { key: string; policy: ManagedPolicy | null } | null = null;

/**
 * The policy in force now, or null when there is no file. Read again when the file changes (its size and time), so
 * an admin's update applies without a restart.
 */
export function managedPolicy(): ManagedPolicy | null {
  const file = policyPath();
  let key: string;
  try {
    const s = statSync(file);
    key = `${file}:${s.size}:${s.mtimeMs}`;
  } catch (e) {
    // No file: no policy. Any other reason it can't be looked at (permissions) fails closed.
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return (cache = { key: "", policy: null }).policy;
    return { ...LOCKED, error: `The managed policy at ${file} can't be read.` };
  }
  if (cache?.key === key) return cache.policy;
  let policy: ManagedPolicy;
  try {
    const text = readFileSync(file, "utf8");
    if (text.length > 200_000) throw new PolicyError("managed-policy.json is too big.");
    policy = parsePolicy(text);
  } catch (e) {
    const why = e instanceof PolicyError ? e.message : `It can't be read (${e instanceof Error ? e.message : String(e)}).`;
    policy = { ...LOCKED, error: `The managed policy at ${file} is broken, so tools and your own providers are off until your admin fixes it: ${why}` };
  }
  cache = { key, policy };
  return policy;
}

const wildcard = (pattern: string, name: string) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`).test(name);

/** The policy's tool rule that matches `name`, or null. */
export function toolDeniedBy(policy: ManagedPolicy | null, name: string): string | null {
  return policy?.tools.deny.find((p) => wildcard(p, name)) ?? null;
}

/**
 * Whether a command rule matches one simple command. The same rule language as saved approvals; the agent host's twin
 * is web/src/lib/agent/tools.ts ruleMatches / deniedBy (the main process can't import the web app's code).
 */
function ruleMatches(rule: string, command: string): boolean {
  const c = command.trim().replace(/\s+/g, " ");
  if (!rule.includes("*")) return c === rule || c.startsWith(rule + " ");
  const body = rule.endsWith(" *") ? rule.slice(0, -2) : rule;
  const re = body.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
  return new RegExp(`^${re}${rule.endsWith(" *") ? "( .*)?" : ""}$`).test(c);
}

/** The policy's deny rule that matches any part of a command (chains, pipes and substitutions looked into), or null. */
export function commandDeniedBy(policy: ManagedPolicy | null, command: string): string | null {
  if (!policy?.commands.deny.length) return null;
  const parts = command
    .split(/;|&&|\|\||\||&|\n|`|\$\(|\)|\(/)
    .map((p) => p.trim().replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)+/, ""))
    .filter(Boolean);
  if (!parts.length) parts.push("");
  return policy.commands.deny.find((r) => parts.some((p) => r === "*" || ruleMatches(r, p))) ?? null;
}

/** Why a call is refused by the policy, or null: the tool rules first, then the command rules for tools that run one. */
export function policyRefusal(policy: ManagedPolicy | null, name: string, args: Record<string, unknown>): string | null {
  if (!policy) return null;
  if (policy.error) return policy.error;
  const tool = toolDeniedBy(policy, name);
  if (tool) return `Not run: your organization's policy turns off ${name} (rule "${tool}"). Do it another way, or ask the user.`;
  const command = name === "run_command" || name === "start_background" || name === "run_terminal" ? String(args.command ?? "") : null;
  const rule = command === null ? null : commandDeniedBy(policy, command);
  return rule ? `Not run: your organization's policy blocks commands matching "${rule}". Do it another way, or ask the user.` : null;
}
