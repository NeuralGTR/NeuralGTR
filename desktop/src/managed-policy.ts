/**
 * Managed policy for teams (docs/product/desktop.md#managed-policy): a JSON file an admin puts at a system path, which
 * fixes command rules, permission modes, the sandbox, tools and providers on every machine. Users can't loosen it:
 * it lives where only an admin can write, the app never writes it, and its rules come last in the one allow/deny
 * list (project, then the user's own, then the team's; the last rule that matches a call decides,
 * docs/product/desktop.md#permission-rules). An allowed mode list hides the rest.
 *
 * Read here, in plain Node (the main process and `ngtr` both use it), and enforced where the work happens: project
 * tool calls (run-tool.ts), MCP and computer-access calls and the sandbox switch (code/host.ts). The parsed policy is
 * also handed on: to the agent host (modes and rules, for the agent's own messages), to the bundled server
 * (`NEURALGTR_MANAGED_POLICY`, which drops providers it doesn't allow) and to the page (to show what is locked).
 *
 * A file that exists but can't be read or parsed fails closed: every tool and every external provider is refused
 * until the admin fixes it, and the app says so.
 *
 * Team settings from a URL (docs/product/desktop.md#team-settings-from-a-url): the file can name the organization
 * (`"organization": "example.com"`, its `.well-known` address) or a `"url"`. The main process fetches that policy and
 * keeps the last good copy, which is merged in here; the file's own rules decide last, so the copy (which may sit in
 * the user's folder) can only add to them. Until a first copy is fetched, the policy is the locked one.
 */

import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { guardedGet } from "./net-guard.js";

import { judgeCommand, shellDialect } from "./shell-parse.js";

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
  /** Permission rules in the shared vocabulary ("allow command(npm test)", "deny mcp__*"), after the keys above. */
  rules: string[];
  /** Bring-your-own-model limits: provider kinds allowed (null: all), and for custom endpoints the origins allowed (null: any). */
  providers: { allow: string[] | null; endpoints: string[] | null };
  /** The problem with the file, when it couldn't be used (the policy is then the locked one). */
  error?: string;
  /** Where the team's settings come from when the file names a URL, and when they were last fetched (for Settings). */
  remote?: { url: string; fetched: string | null; note?: string };
}

/** What a broken policy file means: nothing runs and no external provider is used, until the admin fixes it. */
export const LOCKED: Omit<ManagedPolicy, "error"> = {
  commands: { allow: [], deny: ["*"] },
  modes: ["plan"],
  sandbox: "required",
  tools: { deny: ["*"] },
  rules: [],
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
  const known = new Set(["version", "commands", "modes", "sandbox", "tools", "rules", "providers"]);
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
    rules: strings(o.rules, "rules", (s) => parseStatement(s) !== null),
    providers: {
      allow: providers.allow === undefined ? null : strings(providers.allow, "providers.allow", (s) => /^[a-z-]{1,40}$/.test(s)),
      endpoints,
    },
  };
}

/** The address of a policy the file points to: `organization` (its .well-known address) or `url`; checked, https only. */
function sourceOf(o: Record<string, unknown>): string | null {
  if (o.organization !== undefined && o.url !== undefined) throw new PolicyError('Use "organization" or "url", not both.');
  if (o.organization !== undefined) {
    const d = typeof o.organization === "string" ? o.organization.trim().toLowerCase() : "";
    if (!/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(d)) throw new PolicyError('"organization" must be a domain, like example.com.');
    return `https://${d}/.well-known/neuralgtr/managed-policy.json`;
  }
  if (o.url === undefined) return null;
  let u: URL | null = null;
  try {
    u = typeof o.url === "string" ? new URL(o.url) : null;
  } catch {
    // reported below
  }
  if (!u || u.protocol !== "https:" || u.username || u.password) throw new PolicyError('"url" must be an https:// address.');
  return u.toString();
}

/** The admin's file: its own policy, and the address of the team's policy if it names one. */
export function parsePolicyFile(text: string): { policy: ManagedPolicy; source: string | null } {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new PolicyError("managed-policy.json is not valid JSON.");
  }
  const { organization, url, ...rest } = section(v, "The policy");
  const source = sourceOf({ organization, url });
  return { policy: parsePolicy(JSON.stringify(rest)), source };
}

/** The policy's rules as written-out statements, in its own order. */
const statementTexts = (p: ManagedPolicy) => policyStatements(p).map((s) => `${s.effect} ${s.target}`);
const both = <T>(a: T[] | null, b: T[] | null): T[] | null => (a && b ? a.filter((x) => b.includes(x)) : (a ?? b));

/**
 * The file's policy with the team's fetched one: the fetched rules first and the file's after, so a rule in the file
 * decides last; modes and providers are only what both allow, and either can require the sandbox.
 */
export function combinePolicies(local: ManagedPolicy, remote: ManagedPolicy): ManagedPolicy {
  const modes = both(remote.modes, local.modes);
  return {
    commands: { allow: [], deny: [] },
    modes: modes && !modes.length ? ["plan"] : modes,
    sandbox: local.sandbox === "required" || remote.sandbox === "required" ? "required" : null,
    tools: { deny: [] },
    rules: [...statementTexts(remote), ...statementTexts(local)],
    providers: { allow: both(remote.providers.allow, local.providers.allow), endpoints: both(remote.providers.endpoints, local.providers.endpoints) },
  };
}

/**
 * Where the last fetched copy is kept: next to the admin's file when the app may write there (then only an admin
 * can change it), else in the user's own ~/.neuralgtr. Read in this order.
 */
export const remoteCopyPaths = () => [path.join(path.dirname(policyPath()), "managed-policy.remote.json"), path.join(os.homedir(), ".neuralgtr", "managed-policy.remote.json")];

interface RemoteCopy {
  url: string;
  fetched: string;
  etag?: string;
  text: string;
  note?: string;
}

/** The last copy fetched from `url`, checked, or null when there is none (a copy of another address doesn't count). */
export function readRemoteCopy(url: string): { policy: ManagedPolicy; copy: RemoteCopy } | null {
  for (const file of remoteCopyPaths()) {
    try {
      const copy = JSON.parse(readFileSync(file, "utf8")) as RemoteCopy;
      if (copy.url !== url || typeof copy.text !== "string") continue;
      return { policy: parsePolicy(copy.text), copy };
    } catch {
      // missing or unreadable: try the next place
    }
  }
  return null;
}

function writeRemoteCopy(copy: RemoteCopy): void {
  const text = JSON.stringify(copy, null, 2);
  for (const file of remoteCopyPaths()) {
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      writeFileSync(tmp, text);
      renameSync(tmp, file);
      return;
    } catch {
      // not writable here: the next place
    }
  }
}

/**
 * Fetches the team's policy from `url` and keeps it when it is valid. When the address can't be reached or answers
 * something invalid, the last good copy stays in force and only gets a note saying why.
 */
export async function refreshRemoteCopy(url: string): Promise<void> {
  const old = readRemoteCopy(url)?.copy;
  try {
    // A team's settings server may be on the company network: https is required, a private address is not refused.
    const r = await guardedGet(url, { maxBytes: 200_000, publicOnly: false, etag: old?.etag, timeoutMs: 15_000 });
    const fetched = new Date().toISOString();
    if (r.notModified) {
      if (old) writeRemoteCopy({ ...old, fetched, note: undefined });
      return;
    }
    const text = r.body.toString("utf8");
    parsePolicy(text);
    writeRemoteCopy({ url, fetched, etag: r.etag, text });
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    if (old) writeRemoteCopy({ ...old, note: `The last fetch failed (${why}), so the copy from ${old.fetched} is in force.` });
    else lastFailure = { url, why };
  }
}

/** Why the first fetch failed, when there is no copy yet (said in the locked policy's message). */
let lastFailure: { url: string; why: string } | null = null;

/** Fetches the team's policy now if the admin's file names one (the main process calls this at start and hourly). */
export async function syncRemotePolicy(): Promise<void> {
  let text: string;
  try {
    text = readFileSync(policyPath(), "utf8");
  } catch {
    return;
  }
  let source: string | null;
  try {
    source = parsePolicyFile(text).source;
  } catch {
    return;
  }
  if (source) await refreshRemoteCopy(source);
}

let cache: { key: string; policy: ManagedPolicy | null } | null = null;

const stamp = (file: string) => {
  try {
    const s = statSync(file);
    return `${s.size}:${s.mtimeMs}`;
  } catch {
    return "-";
  }
};

/**
 * The policy in force now, or null when there is no file. Read again when the file or the fetched copy changes (size
 * and time), so an admin's update applies without a restart.
 */
export function managedPolicy(): ManagedPolicy | null {
  const file = policyPath();
  let key: string;
  try {
    const s = statSync(file);
    key = `${file}:${s.size}:${s.mtimeMs}:${remoteCopyPaths().map(stamp).join(":")}:${lastFailure?.why ?? ""}`;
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
    const { policy: local, source } = parsePolicyFile(text);
    if (!source) policy = local;
    else {
      const got = readRemoteCopy(source);
      if (got) policy = { ...combinePolicies(local, got.policy), remote: { url: source, fetched: got.copy.fetched, ...(got.copy.note ? { note: got.copy.note } : {}) } };
      else {
        const why = lastFailure?.url === source ? ` (${lastFailure.why})` : "";
        policy = {
          ...LOCKED,
          remote: { url: source, fetched: null },
          error: `Your organization's settings haven't been fetched from ${source} yet${why}, so tools and your own providers are off until they are.`,
        };
      }
    }
  } catch (e) {
    const why = e instanceof PolicyError ? e.message : `It can't be read (${e instanceof Error ? e.message : String(e)}).`;
    policy = { ...LOCKED, error: `The managed policy at ${file} is broken, so tools and your own providers are off until your admin fixes it: ${why}` };
  }
  cache = { key, policy };
  return policy;
}

const wildcard = (pattern: string, name: string) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`).test(name);

/*
 * Permission rules (docs/product/desktop.md#permission-rules). The agent host's twin is web/src/lib/agent/policy.ts
 * (the main process can't import the web app's code); the two are tested on the same cases, and the shell parser
 * both use (./shell-parse.ts) is a copy of web/src/lib/agent/shell-parse.ts, kept identical by a test.
 */

/** A rule: "allow" or "deny", then a tool name pattern (`mcp__*`) or `command(<command rule>)`. */
export interface Statement {
  effect: "allow" | "deny";
  target: string;
}

/** Tools whose `command` argument `command(...)` rules look at. */
const COMMAND_TOOLS = new Set(["run_command", "start_background", "run_terminal"]);
const CHAINING = /[;&|`$<>(){}\n]/;

/** "deny command(git push *)" or "allow mcp__docs__*" as a rule, or null when it isn't one. */
export function parseStatement(text: string): Statement | null {
  const m = /^(allow|deny) (.+)$/.exec(text.trim().replace(/\s+/g, " "));
  if (!m) return null;
  const effect = m[1] as Statement["effect"];
  const command = /^command\((.+)\)$/.exec(m[2]);
  if (command) {
    const rule = command[1].trim();
    // An allow rule never covers a whole shell (a lone `*`) or a rule with chaining characters; a deny rule may be `*`.
    if (CHAINING.test(rule) || (rule === "*" && effect === "allow")) return null;
    return { effect, target: `command(${rule})` };
  }
  return /^[\w*-]{1,100}$/.test(m[2]) ? { effect, target: m[2] } : null;
}

/** Whether a tool-name rule applies to a call (`command(...)` rules are judged over the whole line in policyDecision). */
const nameMatches = (s: Statement, name: string) => !s.target.startsWith("command(") && wildcard(s.target, name);

/** The policy as rules, in order: its command allows, command denies, tool denies, then its `rules`. */
export function policyStatements(policy: ManagedPolicy): Statement[] {
  return [
    ...policy.commands.allow.map((r): Statement => ({ effect: "allow", target: `command(${r})` })),
    ...policy.commands.deny.map((r): Statement => ({ effect: "deny", target: `command(${r})` })),
    ...policy.tools.deny.map((t): Statement => ({ effect: "deny", target: t })),
    ...policy.rules.flatMap((r) => parseStatement(r) ?? []),
  ];
}

export interface Decision extends Statement {
  /** Why the command couldn't be read for sure, when that is why a deny rule refuses it. */
  unreadable?: string;
}

/**
 * The policy's rule that decides a call, or null when none does: the last tool-name rule that matches, or for a
 * command tool the judgement of its `command(...)` rules over the parsed line (shell-parse.ts), whichever comes later.
 */
export function policyDecision(policy: ManagedPolicy | null, name: string, args: Record<string, unknown>): Decision | null {
  if (!policy) return null;
  const rules = policyStatements(policy);
  const byName = rules.findLastIndex((s) => nameMatches(s, name));
  if (!COMMAND_TOOLS.has(name)) return byName >= 0 ? rules[byName] : null;
  const commandRules = rules.flatMap((s, index) => (s.target.startsWith("command(") ? [{ effect: s.effect, rule: s.target.slice(8, -1), index }] : []));
  const j = judgeCommand(String(args.command ?? ""), shellDialect(process.platform), commandRules);
  const byCommand = j.verdict === "none" ? -1 : commandRules[j.rule].index;
  if (byName > byCommand) return rules[byName];
  if (byCommand < 0) return null;
  return j.verdict === "deny" && j.unreadable ? { ...rules[byCommand], unreadable: j.unreadable } : rules[byCommand];
}

/**
 * Why a call is refused by the policy, or null. The team's rules come last in the list, so a team rule that matches
 * decides: the user's and the project's rules can't undo it.
 */
export function policyRefusal(policy: ManagedPolicy | null, name: string, args: Record<string, unknown>): string | null {
  if (!policy) return null;
  if (policy.error) return policy.error;
  const d = policyDecision(policy, name, args);
  if (d?.effect !== "deny") return null;
  if (d.unreadable) return `Not run: this command can't be checked against your organization's deny rules because ${d.unreadable} (rule "${d.target}" may apply). Run it as plain commands, or ask the user.`;
  return d.target.startsWith("command(")
    ? `Not run: your organization's policy blocks this command (rule "${d.target}"). Do it another way, or ask the user.`
    : `Not run: your organization's policy turns off ${name} (rule "${d.target}"). Do it another way, or ask the user.`;
}
