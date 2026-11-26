/**
 * A team's managed policy (docs/product/desktop.md#managed-policy), as the web app's code sees it. The desktop app's
 * main process reads and checks the admin's file (desktop/src/managed-policy.ts, the format's one parser) and
 * enforces it on every tool call; it hands the parsed policy to the agent host (the `code:managed-policy` call), the
 * bundled server (`NEURALGTR_MANAGED_POLICY`) and the page. Here it hides what the policy turns off, clamps the
 * permission mode, adds its command rules and drops providers it doesn't allow. Without the desktop app there is
 * no policy.
 */

import { MODES, deniedBy, ruleMatches, type Mode } from "@/lib/agent/tools";

export interface ManagedPolicy {
  commands: { allow: string[]; deny: string[] };
  modes: Mode[] | null;
  sandbox: "required" | null;
  tools: { deny: string[] };
  providers: { allow: string[] | null; endpoints: string[] | null };
  error?: string;
}

const list = (v: unknown): string[] | null => (Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]) : null);

/**
 * The policy from the desktop app (an IPC answer or an env var), or null for none. It was checked where it was read;
 * this only guards the shape, and anything that doesn't fit fails closed to the locked policy.
 */
export function readPolicy(v: unknown): ManagedPolicy | null {
  if (v === null || v === undefined || v === "") return null;
  let o: unknown = v;
  if (typeof v === "string") {
    try {
      o = JSON.parse(v);
    } catch {
      o = undefined;
    }
  }
  const r = (o && typeof o === "object" ? o : {}) as Record<string, Record<string, unknown> | unknown>;
  const commands = (r.commands ?? {}) as Record<string, unknown>;
  const tools = (r.tools ?? {}) as Record<string, unknown>;
  const providers = (r.providers ?? {}) as Record<string, unknown>;
  const allow = list(commands.allow);
  const deny = list(commands.deny);
  const toolDeny = list(tools.deny);
  const modes = r.modes === null ? null : list(r.modes);
  if (!allow || !deny || !toolDeny || (r.modes !== null && !modes)) return { ...LOCKED, error: "The managed policy couldn't be read." };
  return {
    commands: { allow, deny },
    modes: modes as Mode[] | null,
    sandbox: r.sandbox === "required" ? "required" : null,
    tools: { deny: toolDeny },
    providers: { allow: providers.allow === null ? null : (list(providers.allow) ?? []), endpoints: providers.endpoints === null ? null : (list(providers.endpoints) ?? []) },
    ...(typeof r.error === "string" ? { error: r.error } : {}),
  };
}

const LOCKED: ManagedPolicy = {
  commands: { allow: [], deny: ["*"] },
  modes: ["plan"],
  sandbox: "required",
  tools: { deny: ["*"] },
  providers: { allow: [], endpoints: [] },
};

const wildcard = (pattern: string, name: string) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`).test(name);

/** Whether the policy turns this tool off (never offered, never run). */
export function toolOff(policy: ManagedPolicy | null, name: string): boolean {
  return !!policy && (!!policy.error || policy.tools.deny.some((p) => wildcard(p, name)));
}

/** The mode a session runs in: its own when the policy allows it, else the policy's first allowed one. */
export function allowedMode(policy: ManagedPolicy | null, mode: Mode): Mode {
  if (!policy?.modes || policy.modes.includes(mode)) return mode;
  return policy.modes.includes("ask") ? "ask" : policy.modes[0];
}

/** The permission modes to offer in pickers: the ones the policy allows. */
export const modesFor = (policy: ManagedPolicy | null) => MODES.filter((m) => !policy?.modes || policy.modes.includes(m.id));

/** Why the policy refuses a call (its tool rules, then its command rules), or null. The main process checks it again. */
export function policyRefusal(policy: ManagedPolicy | null, name: string, args: Record<string, unknown>): string | null {
  if (!policy) return null;
  if (policy.error) return policy.error;
  if (toolOff(policy, name)) return `Not run: your organization's policy turns off ${name}. Do it another way, or ask the user.`;
  if (name !== "run_command" && name !== "start_background") return null;
  const command = String(args.command ?? "");
  const rule = policy.commands.deny.includes("*") ? "*" : deniedBy(policy.commands.deny, command);
  return rule ? `Not run: your organization's policy blocks commands matching "${rule}". Do it another way, or ask the user.` : null;
}

/** Whether a command is one the policy lets run without asking (its allow rules, added to the project's own). */
export const policyAllows = (policy: ManagedPolicy | null, command: string) => !!policy?.commands.allow.some((r) => ruleMatches(r, command));

/** Why the policy doesn't allow a provider connection, or null: its kind, then (for a custom endpoint) its origin. */
export function providerRefusal(policy: ManagedPolicy | null, c: { kind: string; baseUrl: string; label?: string }): string | null {
  if (!policy) return null;
  const name = c.label || c.kind;
  if (policy.error) return policy.error;
  if (policy.providers.allow && !policy.providers.allow.includes(c.kind)) return `Your organization's policy doesn't allow ${name}.`;
  if (c.kind === "custom" && policy.providers.endpoints) {
    let origin = "";
    try {
      origin = new URL(c.baseUrl).origin;
    } catch {
      // not a URL: not allowed
    }
    if (!policy.providers.endpoints.includes(origin)) return `Your organization's policy doesn't allow the endpoint ${origin || c.baseUrl}.`;
  }
  return null;
}
